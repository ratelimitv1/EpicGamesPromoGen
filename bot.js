const { chromium } = require('patchright');
const axios = require('axios');
const readline = require('readline');
const fs = require('fs').promises;
const fsSync = require('fs');
const { exec } = require('child_process');
const path = require('path');
const os = require('os');
const AdmZip = require('adm-zip');
const { ImapFlow } = require('imapflow');

const config      = JSON.parse(require('fs').readFileSync('./input/config.json', 'utf-8'));
const USE_ADB     = config.useAdb;
const NOPECHA_KEY = config.nopechaKey || '';
const NOPECHA_EXT = path.join(__dirname, 'nopecha_extension');
const IMAP_HOST   = 'mail.realev.online';
const IMAP_PORT   = 993;

// ─── Mailcow config ───────────────────────────────────────────────────────────
const MAILCOW_BASE   = 'https://mail.realev.online';
const MAILCOW_APIKEY = '3AAA2F-8690BF-719F10-A7EB00-0733FD';
const MAIL_DOMAIN    = 'realev.online';

const mailcow = axios.create({
  baseURL: MAILCOW_BASE,
  headers: { 'X-API-Key': MAILCOW_APIKEY, 'Content-Type': 'application/json' },
  timeout: 15000,
});

// ─── Colors ───────────────────────────────────────────────────────────────────
const C = {
  reset: '\x1b[0m', red: '\x1b[31m', green: '\x1b[32m',
  yellow: '\x1b[33m', cyan: '\x1b[36m', white: '\x1b[37m',
  grey: '\x1b[90m', bold: '\x1b[1m',
};

function ts() {
  const n = new Date();
  return `${String(n.getHours()).padStart(2,'0')}:${String(n.getMinutes()).padStart(2,'0')}:${String(n.getSeconds()).padStart(2,'0')}`;
}

const TAG = {
  success: { label: 'COP', color: C.green  },
  info:    { label: 'INF', color: C.cyan   },
  warning: { label: 'WAR', color: C.yellow },
  error:   { label: 'DBG', color: C.red    },
};

function log(message, type = 'info', threadId = null) {
  const { label, color } = TAG[type] || TAG.info;
  const tid = threadId !== null ? `  ${C.grey}T${threadId}${C.reset}` : '';
  console.log(`${C.grey}${ts()}${C.reset}  ${color}${C.bold}${label}${C.reset}${tid}  ${C.white}${message}${C.reset}`);
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─── Helpers ──────────────────────────────────────────────────────────────────
function rndItem(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randomStr(len = 10) {
  const c = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = ''; for (let i = 0; i < len; i++) s += c[Math.floor(Math.random()*c.length)]; return s;
}

function generateRandomDisplayName(len = 16) {
  const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let r = ''; for (let i = 0; i < len; i++) r += c[Math.floor(Math.random()*c.length)]; return r;
}

function generateRandomFirstName() {
  return rndItem(['James','John','Robert','Michael','William','David','Richard','Joseph','Thomas',
    'Emma','Olivia','Sophia','Isabella','Charlotte','Amelia','Mia','Harper','Evelyn']);
}

function generateRandomLastName() {
  return rndItem(['Smith','Johnson','Williams','Brown','Jones','Garcia','Miller','Davis',
    'Rodriguez','Martinez','Wilson','Anderson','Taylor','Moore','Jackson','Martin','Lee']);
}

function generateRandomPassword(len = 16) {
  const lower='abcdefghijklmnopqrstuvwxyz', upper='ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        nums='0123456789', spec='!@#$%^&*';
  let p = lower[Math.floor(Math.random()*lower.length)]
        + upper[Math.floor(Math.random()*upper.length)]
        + nums[Math.floor(Math.random()*nums.length)]
        + spec[Math.floor(Math.random()*spec.length)];
  const all = lower+upper+nums+spec;
  for (let i = p.length; i < len; i++) p += all[Math.floor(Math.random()*all.length)];
  return p.split('').sort(() => Math.random()-0.5).join('');
}

// ─── Mailcow: create + delete mailboxes ───────────────────────────────────────
async function createMailcowMailbox() {
  const localPart = randomStr(10);
  const email     = `${localPart}@${MAIL_DOMAIN}`;
  const password  = generateRandomPassword();

  const resp = await mailcow.post('/api/v1/add/mailbox', {
    local_part:      localPart,
    domain:          MAIL_DOMAIN,
    password:        password,
    password2:       password,
    name:            `${generateRandomFirstName()} ${generateRandomLastName()}`,
    quota:           '256',
    active:          '1',
    force_pw_update: '0',
    tls_enforce_in:  '0',
    tls_enforce_out: '0',
  });

  const first = Array.isArray(resp.data) ? resp.data[0] : resp.data;
  if (!first || first.type !== 'success') throw new Error(`mailcow: ${JSON.stringify(resp.data)}`);

  log(`Mailbox Created | ${email}`, 'success');
  return { email, password, full_account: `${email}:${password}::` };
}

async function deleteMailcowMailbox(email) {
  try { await mailcow.delete('/api/v1/delete/mailbox', { data: [email] }); } catch(_) {}
}

// ─── Provision N mailboxes in parallel ────────────────────────────────────────
async function provisionAccounts(count) {
  log(`Creating ${count} mailbox(es) on realev.online...`);
  const results = await Promise.all(
    Array.from({ length: count }, (_, i) =>
      createMailcowMailbox().catch(e => { log(`Mailbox ${i+1} failed | ${e.message}`, 'error'); return null; })
    )
  );
  return results.filter(Boolean);
}

// ─── Email decoding ───────────────────────────────────────────────────────────
function decodeQP(str) {
  return str.replace(/=\r?\n/g,'').replace(/=([0-9A-Fa-f]{2})/g,(_,h)=>String.fromCharCode(parseInt(h,16)));
}

function decodeEmailBody(raw) {
  const parts = [];
  for (const m of raw.matchAll(/Content-Transfer-Encoding:\s*base64[\s\S]*?\r?\n\r?\n([\s\S]+?)(?=\r?\n--|\r?\n\r?\nContent-|$)/gi))
    try { parts.push(Buffer.from(m[1].replace(/\s/g,''),'base64').toString('utf-8')); } catch(_){}
  for (const m of raw.matchAll(/Content-Transfer-Encoding:\s*quoted-printable[\s\S]*?\r?\n\r?\n([\s\S]+?)(?=\r?\n--|\r?\n\r?\nContent-|$)/gi))
    parts.push(decodeQP(m[1]));
  if (!parts.length) parts.push(raw);
  return parts.join('\n');
}

function extractOTP(text) {
  if (!text) return null;
  const m1 = text.match(/>\s*\n\s*(\d{6})\s*\n\s*</);
  if (m1) return m1[1];
  const patterns = [
    /use this code to verify[^\d]*(\d{6})/i,
    /verification code[^\d]*(\d{6})/i,
    /security code[^\d]*(\d{6})/i,
    /your code is[^\d]*(\d{6})/i,
    /enter this code[^\d]*(\d{6})/i,
    />\s*(\d{6})\s*</,
  ];
  for (const p of patterns) { const m = text.match(p); if (m) return m[1]; }
  return null;
}

// ─── IMAP OTP fetcher ─────────────────────────────────────────────────────────
async function fetchOTP(accountInfo, maxWaitMs = 120000, onResend = null, threadId = null) {
  const { email, password } = accountInfo;
  const FOLDERS = ['INBOX','Junk','Trash'];
  const spin = ['-','\\','|','/']; let si = 0;
  const started = Date.now(); let lastResend = -999;

  function mkClient() {
    const c = new ImapFlow({ host:IMAP_HOST, port:IMAP_PORT, secure:true,
      auth:{user:email,pass:password}, logger:false, tls:{rejectUnauthorized:false},
      connectionTimeout:8000, greetingTimeout:4000, socketTimeout:10000 });
    c.on('error',()=>{}); return c;
  }

  // Baseline snapshot — only accept emails newer than this
  const baseline = {};
  try {
    const snap = mkClient(); await snap.connect();
    for (const f of FOLDERS) {
      try {
        const lock = await snap.getMailboxLock(f);
        try { const u = await snap.search({all:true},{uid:true}); baseline[f] = u.length ? Math.max(...u) : 0; }
        finally { lock.release(); }
      } catch(_) { baseline[f] = 0; }
    }
    try { await snap.logout(); } catch(_) {}
  } catch(_) { for (const f of FOLDERS) baseline[f] = 0; }

  while (Date.now() - started < maxWaitMs) {
    const elapsed = Math.floor((Date.now()-started)/1000);
    const tid = threadId !== null ? `  ${C.grey}T${threadId}${C.reset}` : '';
    process.stdout.write(`\r${C.grey}${ts()}${C.reset}  ${C.cyan}${C.bold}INF${C.reset}${tid}  ${C.white}${spin[si++%4]} Waiting for OTP... (${elapsed}s)${C.reset}   `);

    if (typeof onResend === 'function' && elapsed >= 15 && elapsed - lastResend >= 30) {
      lastResend = elapsed; try { await onResend(); } catch(_) {}
    }

    let client;
    try {
      client = mkClient(); await client.connect();
      for (const f of FOLDERS) {
        try {
          const lock = await client.getMailboxLock(f);
          try {
            const all = await client.search({all:true},{uid:true});
            const newU = all.filter(u => u > (baseline[f]||0));
            if (!newU.length) continue;
            for await (const msg of client.fetch(newU.reverse(),{source:true},{uid:true})) {
              const raw = msg.source?.toString()||'';
              if (!raw.toLowerCase().includes('epicgames')) continue;
              const otp = extractOTP(decodeEmailBody(raw));
              if (otp) { process.stdout.write('\n'); lock.release(); try{await client.logout();}catch(_){} return otp; }
            }
          } finally { lock.release(); }
        } catch(_) {}
      }
      try { await client.logout(); } catch(_) {}
    } catch(_) { try { await client?.logout(); } catch(_) {} }

    await delay(500);
  }
  process.stdout.write('\n'); return null;
}

// ─── File helpers ─────────────────────────────────────────────────────────────
async function ensureNopechaExtension() {
  if (fsSync.existsSync(path.join(NOPECHA_EXT,'manifest.json'))) return;
  log('Downloading NopeCHA extension...');
  const zipPath = path.join(__dirname,'nopecha.zip');
  const resp = await axios.get('https://github.com/NopeCHALLC/nopecha-extension/releases/latest/download/chromium.zip',{responseType:'arraybuffer',maxRedirects:10});
  fsSync.writeFileSync(zipPath, resp.data);
  new AdmZip(zipPath).extractAllTo(NOPECHA_EXT, true);
  fsSync.unlinkSync(zipPath);
  log('NopeCHA extension ready','success');
}

const OUTPUT_DIR   = path.join(__dirname,'output');
const SUCCESS_FILE = path.join(OUTPUT_DIR,'success.txt');
const LOCK_FILE    = path.join(OUTPUT_DIR,'success.txt.lock');

if (!fsSync.existsSync(OUTPUT_DIR)) fsSync.mkdirSync(OUTPUT_DIR, { recursive: true });

async function withFileLock(fn, timeout=10000) {
  const deadline = Date.now()+timeout;
  while(true) {
    try { const fd=fsSync.openSync(LOCK_FILE,'wx'); fsSync.closeSync(fd); break; }
    catch(_) { if(Date.now()>deadline) throw new Error('Lock timeout'); await delay(50); }
  }
  try { return await fn(); } finally { try{fsSync.unlinkSync(LOCK_FILE);}catch(_){} }
}

// ─── Main browser flow ────────────────────────────────────────────────────────
async function runThread(threadId, accountInfo) {
  if (!accountInfo?.email) { log('No account.','warning',threadId); return; }
  const { email, password, full_account } = accountInfo;
  log(`Using | ${email}`,'info',threadId);

  const userDataDir = path.join(os.tmpdir(),`epic_t${threadId}_${Date.now()}`);

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${NOPECHA_EXT}`,
      `--load-extension=${NOPECHA_EXT}`,
      '--disable-background-networking','--disable-background-timer-throttling',
      '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows',
      '--disable-features=InterestFeedContent','--media-cache-size=1','--disk-cache-size=1',
    ],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    viewport: { width:1280, height:720 }, locale:'en-US', timezoneId:'Asia/Kolkata',
    permissions: [], extraHTTPHeaders: {'accept-language':'en-US,en;q=0.9'},
  });

  await context.addInitScript(() => {
    Object.defineProperty(navigator,'webdriver',{get:()=>undefined});
    Object.defineProperty(navigator,'plugins',{get:()=>[1,2,3]});
    Object.defineProperty(navigator,'languages',{get:()=>['en-US','en']});
    window.chrome = {runtime:{}};
  });

  await context.route('**/*', route => {
    const t = route.request().resourceType();
    if (t === 'media' || t === 'font') return route.abort();
    route.continue();
  });

  if (NOPECHA_KEY) {
    try {
      const setup = await context.newPage();
      await setup.goto(`https://nopecha.com/setup#${NOPECHA_KEY}`,{waitUntil:'domcontentloaded',timeout:10000});
      await setup.waitForTimeout(2000);
      await setup.close();
    } catch(_) {}
  }

  const page = await context.newPage();
  context.on('page', p => {
    if (p === page) return;
    setTimeout(() => { if (!p.isClosed()) p.close().catch(()=>{}); }, 500);
  });

  // Track invalid email signal from Epic API
  let invalidEmail = false;
  page.on('response', async response => {
    if (response.url().includes('epicgames.com/id/api/account')) {
      try {
        if (response.status() === 400 && (await response.text()).includes('invalid_email')) {
          invalidEmail = true;
          log(`Invalid email | ${email} — deleting mailbox`, 'error', threadId);
          deleteMailcowMailbox(email).catch(() => {});
          context.close().catch(() => {});
        }
      } catch(_) {}
    }
  });

  try {
    log('Opening Registration...','info',threadId);
    await page.goto(
      'https://www.epicgames.com/id/register/date-of-birth?lang=en-US&redirect_uri=https://store.epicgames.com/p/discord--discord-nitro?lang=en-US',
      {waitUntil:'domcontentloaded',timeout:30000}
    );

    await page.waitForSelector('#day',{timeout:15000,state:'visible'});
    await page.click('#month');
    await page.waitForSelector('text=January',{timeout:5000});
    await page.click('text=January');
    await page.fill('#day','1');
    await page.fill('#year','1999');
    await page.click('button:has-text("Continue")');

    await page.waitForSelector('input[type="email"], #email',{timeout:10000,state:'visible'});
    await page.fill('input[type="email"], #email', email);
    await page.click('button:has-text("Continue")');

    await page.waitForSelector('#name',{timeout:10000,state:'visible'});
    await page.fill('#name',        generateRandomFirstName());
    await page.fill('#lastName',    generateRandomLastName());
    await page.fill('#password',    generateRandomPassword());
    await page.fill('#displayName', generateRandomDisplayName());
    await page.click('#tos');
    await page.waitForTimeout(300);
    await page.click('button:has-text("Continue")');
    log('Details Submitted','info',threadId);

    const nextStep = await Promise.race([
      page.waitForSelector('iframe[src*="hcaptcha"]',{timeout:30000}).then(()=>'hcaptcha').catch(()=>null),
      page.waitForSelector('input[type="tel"], input[inputmode="numeric"]',{timeout:30000}).then(()=>'otp').catch(()=>null),
    ]);

    if (nextStep === 'hcaptcha') {
      log('Captcha Detected... | Solving...','warning',threadId);
      await page.waitForSelector('input[type="tel"], input[inputmode="numeric"]',{timeout:120000,state:'visible'});
      log('Captcha Solved','success',threadId);
    } else if (nextStep === 'otp') {
      log('OTP Page Ready','success',threadId);
    } else {
      throw new Error('No captcha or OTP page after 30s');
    }

    await page.waitForTimeout(500);
    log('Fetching OTP via IMAP...','info',threadId);

    const otp = await fetchOTP(accountInfo, 120000, async () => {
      try { const btn = await page.$('text=Resend Email'); if(btn){await btn.click();log('Resend Email Clicked','info',threadId);} } catch(_){}
    }, threadId);

    if (!otp) {
      log('OTP Timeout | No email received','error',threadId);
    } else {
      log(`OTP Received | ${otp}`,'success',threadId);

      const boxes = await page.$$('input[type="tel"], input[inputmode="numeric"]');
      if (boxes.length >= 6) {
        for (let i=0;i<6;i++) { await boxes[i].click(); await boxes[i].fill(otp[i]); }
      } else if (boxes.length === 1) {
        await boxes[0].click(); await boxes[0].fill('');
        await page.keyboard.type(otp,{delay:20});
      } else {
        await page.locator('input[type="tel"], input[inputmode="numeric"]').first().click();
        await page.keyboard.type(otp,{delay:20});
      }

      await page.waitForSelector('button:has-text("Continue")',{timeout:60000,state:'visible'});
      await page.click('button:has-text("Continue")');

      try {
        await page.waitForSelector('button:has-text("Accept")',{timeout:8000,state:'visible'});
        await page.click('button:has-text("Accept")');
        log('EULA Accepted','success',threadId);
      } catch(_) {}

      try {
        await page.waitForURL('**/store.epicgames.com/**',{timeout:25000});
        await page.waitForLoadState('domcontentloaded',{timeout:10000});
      } catch(_) { await delay(3000); }

      log('Claiming Nitro...','info',threadId);

      let result = null;
      let clicked = false;
      for (const btnText of ['Place Order', 'Get', 'Order Now', 'Purchase']) {
        try {
          const btn = await page.waitForSelector(`button:has-text("${btnText}")`, {timeout:5000, state:'visible'});
          if (btn) {
            await btn.click();
            log(`Clicked '${btnText}'`, 'success', threadId);
            await page.waitForTimeout(3000);
            result = { quickPurchaseStatus: 'SUCCESS' };
            clicked = true;
            break;
          }
        } catch(_) {}
      }

      if (!clicked) {
        try {
          result = await page.evaluate(async () => {
            try {
              const res = await fetch(
                'https://egs-platform-service.store.epicgames.com/api/v2/private/egs/purchase/quickPurchase',
                {
                  method:'POST', credentials:'include',
                  headers:{
                    'accept':'application/json, text/plain, */*',
                    'content-type':'application/json',
                    'origin':'https://store.epicgames.com',
                    'x-requested-with':'XMLHttpRequest',
                  },
                  body: JSON.stringify({
                    country:'IN',
                    lineOffers:[{offerId:'11349606fb034b508b7eb4ae00b6e8fa',namespace:'5f3c898b2a3244af99e9900e015717f8'}],
                    locale:'en-US', salesChannel:'Windows-Store-EGSWeb',
                  }),
                }
              );
              const text = await res.text();
              try { return JSON.parse(text); } catch(_) { return {error: text.substring(0,300)}; }
            } catch(e) { return {error:e.message}; }
          });
        } catch(_) {}
      }

      if (result?.quickPurchaseStatus === 'SUCCESS') {
        log(`Purchase Success | ${email}`,'success',threadId);
        await withFileLock(()=>fs.appendFile(SUCCESS_FILE, full_account+'\n','utf-8'));
        log('Saved to success.txt','success',threadId);
      } else {
        const s = result?.quickPurchaseStatus || result?.error || JSON.stringify(result) || 'UNKNOWN';
        log(`Purchase Failed | ${s}`, s==='THROTTLED'?'warning':'error', threadId);
      }
    }

  } catch(err) {
    if (!invalidEmail) log(`Error | ${err.message}`,'error',threadId);
  } finally {
    try { await context.close(); } catch(_) {}
    try { fsSync.rmSync(userDataDir,{recursive:true,force:true}); } catch(_) {}
  }
}

// ─── Entry point ──────────────────────────────────────────────────────────────
async function getThreadCount() {
  return new Promise(resolve => {
    const rl = readline.createInterface({input:process.stdin,output:process.stdout});
    rl.question(`${C.grey}Threads:${C.reset} `, answer => {
      rl.close();
      const n = parseInt(answer);
      if (isNaN(n)||n<=0) { log('Invalid. Using 1.','warning'); resolve(1); }
      else if (n>10) { log('Max 10. Using 10.','warning'); resolve(10); }
      else resolve(n);
    });
  });
}

async function main() {
  console.clear();
  await ensureNopechaExtension();
  const threadCount = await getThreadCount();

  while (true) {
    // Create fresh mailboxes on realev.online for this batch
    const accounts = await provisionAccounts(threadCount);
    if (!accounts.length) { log('No mailboxes could be created. Retrying in 3s...', 'error'); await delay(3000); continue; }

    log(`Starting ${accounts.length} thread(s)`);
    await Promise.all(accounts.map((acc, i) => runThread(i+1, acc)));
    log('Batch complete');

    if (USE_ADB) {
      await new Promise(resolve => {
        exec('adb shell am broadcast -a net.dinglisch.android.tasker.ACTION_TASK -e task_name "reset_airplane"', err => {
          if (err) log(`ADB Error | ${err.message}`,'error'); resolve();
        });
      });
    }
    await delay(3000);
    log('Starting next batch...');
  }
}

main().catch(e => log(`Fatal | ${e.message}`,'error'));