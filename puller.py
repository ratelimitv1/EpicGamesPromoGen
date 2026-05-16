import imaplib
import email
import json
import re
import os
import time
import threading
import quopri
from concurrent.futures import ThreadPoolExecutor, as_completed
from email.header import decode_header

# ─── Mail server config ───────────────────────────────────────────────────────
IMAP_HOST = 'mail.boostcord.shop'
IMAP_PORT = 993

# ─── File paths ───────────────────────────────────────────────────────────────
OUTPUT_DIR   = os.path.join(os.path.dirname(os.path.abspath(__file__)), "output")
os.makedirs(OUTPUT_DIR, exist_ok=True)
SUCCESS_FILE = os.path.join(OUTPUT_DIR, "success.txt")
LOCK_FILE    = os.path.join(OUTPUT_DIR, "success.txt.lock")
PROMO_FILE   = os.path.join(OUTPUT_DIR, "promo.txt")

file_lock = threading.Lock()

# ─── Cross-process file lock ──────────────────────────────────────────────────
def acquire_file_lock(timeout=10):
    deadline = time.time() + timeout
    while True:
        try:
            fd = os.open(LOCK_FILE, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.close(fd)
            return True
        except FileExistsError:
            if time.time() > deadline:
                return False
            time.sleep(0.05)

def release_file_lock():
    try:
        os.remove(LOCK_FILE)
    except Exception:
        pass

# ─── Account file helpers ─────────────────────────────────────────────────────
def read_accounts_from_file(filename=None):
    if filename is None:
        filename = SUCCESS_FILE
    accounts = []
    if not os.path.exists(filename):
        return accounts
    try:
        with file_lock:
            acquire_file_lock()
            try:
                with open(filename, 'r', encoding='utf-8') as f:
                    accounts = [l.strip() for l in f if l.strip()]
            finally:
                release_file_lock()
    except Exception:
        pass
    return accounts

def remove_account_from_file(account_to_remove, filename=None):
    if filename is None:
        filename = SUCCESS_FILE
    if not os.path.exists(filename):
        return False
    try:
        with file_lock:
            acquire_file_lock()
            try:
                with open(filename, 'r', encoding='utf-8') as f:
                    accounts = [l.strip() for l in f if l.strip()]
                if account_to_remove in accounts:
                    accounts.remove(account_to_remove)
                    with open(filename, 'w', encoding='utf-8') as f:
                        f.write('\n'.join(accounts))
                        if accounts:
                            f.write('\n')
                        f.flush()
                    return True
                return False
            finally:
                release_file_lock()
    except Exception as e:
        print(f"✗ Error removing account: {e}")
        return False

def save_promo_to_file(promo_link, filename=None):
    if filename is None:
        filename = PROMO_FILE
    try:
        with file_lock:
            if os.path.exists(filename):
                with open(filename, 'r', encoding='utf-8') as f:
                    existing = {line.strip() for line in f if line.strip()}
                if promo_link in existing:
                    return True
            with open(filename, 'a', encoding='utf-8') as f:
                f.write(promo_link + '\n')
                f.flush()
        return True
    except Exception as e:
        print(f"✗ Error saving promo: {e}")
        return False

# ─── Promo extraction ─────────────────────────────────────────────────────────
PROMO_PATTERNS = [
    r'https?://promos\.discord\.gg/[A-Za-z0-9_\-]+',
    r'https?://discord\.com/billing/promotions/[A-Za-z0-9_\-]+',
    r'https?://discord\.com/gifts/[A-Za-z0-9_\-]+',
    r'https?://discord\.gift/[A-Za-z0-9_\-]+',
]

def extract_discord_promo(text):
    if not text:
        return None
    import urllib.parse

    # Decode various encodings
    cleaned = re.sub(r'=\r?\n', '', text)           # quoted-printable soft breaks
    cleaned = cleaned.replace('=3D', '=')            # =3D -> =
    cleaned = cleaned.replace('&amp;', '&')
    cleaned = cleaned.replace('&#x2F;', '/').replace('&#47;', '/')
    cleaned = cleaned.replace('\\/', '/').replace('%3D', '=')
    try:
        cleaned = urllib.parse.unquote(cleaned)
    except Exception:
        pass

    for pattern in PROMO_PATTERNS:
        match = re.search(pattern, cleaned)
        if match:
            return match.group(0)
    return None

def decode_mime_part(part):
    """Decode a MIME part to a UTF-8 string."""
    payload = part.get_payload(decode=True)
    if not payload:
        return ''
    charset = part.get_content_charset() or 'utf-8'
    try:
        return payload.decode(charset, errors='replace')
    except Exception:
        return payload.decode('utf-8', errors='replace')

def get_email_text(msg):
    """Extract all text (plain + html) from an email.message.Message object."""
    parts = []
    if msg.is_multipart():
        for part in msg.walk():
            ct = part.get_content_type()
            if ct in ('text/plain', 'text/html'):
                parts.append(decode_mime_part(part))
    else:
        parts.append(decode_mime_part(msg))
    return '\n'.join(parts)

# ─── IMAP fetcher ─────────────────────────────────────────────────────────────
def fetch_promo_via_imap(email_addr, password):
    """
    Connect via IMAP SSL, search INBOX + Junk for Discord promo links.
    Returns the promo URL string or None.
    """
    mailboxes_to_check = ['INBOX', 'Junk', 'Spam', 'Junk Email']

    try:
        mail = imaplib.IMAP4_SSL(IMAP_HOST, IMAP_PORT)
        mail.login(email_addr, password)
    except Exception as e:
        return None, f'IMAP login failed: {e}'

    found_promo = None

    try:
        for mailbox in mailboxes_to_check:
            try:
                status, _ = mail.select(mailbox, readonly=True)
                if status != 'OK':
                    continue

                # Search all emails (no sender filter — catches forwarded promos too)
                status, data = mail.search(None, 'ALL')
                if status != 'OK' or not data or not data[0]:
                    continue

                uid_list = data[0].split()
                if not uid_list:
                    continue

                # Check newest emails first (last UIDs), up to 10
                for uid in reversed(uid_list[-10:]):
                    try:
                        status, msg_data = mail.fetch(uid, '(RFC822)')
                        if status != 'OK':
                            continue
                        raw = msg_data[0][1]
                        msg = email.message_from_bytes(raw)
                        body = get_email_text(msg)
                        promo = extract_discord_promo(body)
                        if promo:
                            found_promo = promo
                            break
                    except Exception:
                        continue

                if found_promo:
                    break

            except Exception:
                continue
    finally:
        try:
            mail.logout()
        except Exception:
            pass

    return found_promo, None

# ─── Per-account worker ───────────────────────────────────────────────────────
def process_single_account(account, thread_id, total_accounts):
    """
    account format from success.txt: email:password:: (set by index.js)
    """
    parts = account.split(':')
    email_addr = parts[0] if len(parts) > 0 else ''
    password   = parts[1] if len(parts) > 1 else ''

    result = {
        'account':     email_addr,
        'thread_id':   thread_id,
        'promo_found': False,
        'promos':      [],
        'error':       None,
    }

    if not email_addr or not password:
        result['error'] = 'Bad account format'
        return result

    promo, err = fetch_promo_via_imap(email_addr, password)

    if err:
        result['error'] = err
        return result

    if promo:
        save_promo_to_file(promo)
        result['promos'].append({'folder': 'imap', 'promo': promo})
        result['promo_found'] = True
        remove_account_from_file(account)

    return result

# ─── Threaded runner ──────────────────────────────────────────────────────────
def run_multiple_threads(thread_count, accounts):
    if not accounts:
        print("✗ No accounts found.")
        return []

    actual = min(thread_count, len(accounts))
    all_results = []

    with ThreadPoolExecutor(max_workers=actual) as executor:
        future_to_account = {
            executor.submit(process_single_account, acc, idx, len(accounts)): acc
            for idx, acc in enumerate(accounts, 1)
        }

        for future in as_completed(future_to_account):
            try:
                result = future.result()
                all_results.append(result)

                if result['promo_found']:
                    for pd in result['promos']:
                        print(f"Account {result['thread_id']} | ✓ Promo: {pd['promo']}")
                elif result.get('error'):
                    print(f"Account {result['thread_id']} | ✗ Error: {result['error']}")
                else:
                    print(f"Account {result['thread_id']} | No promo mail found")

            except Exception as e:
                acc = future_to_account[future]
                email_addr = acc.split(':')[0]
                print(f"Thread error [{email_addr}]: {e}")

    return all_results

# ─── Entry point ──────────────────────────────────────────────────────────────
def get_thread_count():
    while True:
        try:
            val = input("Enter number of threads (recommended 20-50): ").strip()
            if not val:
                print("Using default: 20")
                return 20
            n = int(val)
            if n <= 0:
                print("Must be > 0.")
                continue
            return n
        except ValueError:
            print("Invalid number.")
        except KeyboardInterrupt:
            print("\nExiting...")
            exit(0)

if __name__ == "__main__":
    thread_count = get_thread_count()

    accounts = read_accounts_from_file(SUCCESS_FILE)
    if not accounts:
        print(f"✗ No accounts in {SUCCESS_FILE}. Run index.js first.")
        exit(1)

    if thread_count > len(accounts):
        thread_count = len(accounts)

    print(f"\nProcessing {len(accounts)} account(s) with {thread_count} thread(s)...\n")

    results = run_multiple_threads(thread_count, accounts)

    total_promos = sum(len(r['promos']) for r in results)
    print(f"\nDone | Processed: {len(accounts)} | Promos found: {total_promos} | Saved to: {PROMO_FILE}")