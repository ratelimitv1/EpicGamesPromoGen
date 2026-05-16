Epic Games Discord Promo Generator

An advanced Epic Games automation utility designed to automatically create Epic Games accounts, solve captchas, fetch OTP codes from mail providers, and claim Discord promotional rewards efficiently. Supports multi-threading, proxy rotation, custom IMAP mail servers, and automated purchase workflows for large-scale promo generation operations.

Features
Automatic Epic Games account creation
Discord promo claiming automation
Integrated captcha solving using NopeCHA
Custom mail server support (IMAP compatible)
Hotmail / Outlook API mail support
Automatic OTP fetching and verification
Multi-threaded execution
Proxy rotation support
Browser fingerprint handling
Automated EULA acceptance
Automatic purchase / claim workflow
Organized success and error logging
ADB airplane reset support
Fast batch processing
Persistent browser sessions
Config-based setup
Automatic retry handling
Real-time console logging
Files
bot.js                # Main automation script
puller.py             # Promo/account puller utility
package.json          # Node.js dependencies
package-lock.json     # Dependency lock file

input/
├── config.json       # Main configuration file

output/
├── success.txt       # Successfully claimed accounts/promos
├── error_mails.txt   # Failed mail accounts

proxies.txt           # Proxy list (optional)
promo.txt             # Generated promo output
Requirements
Node.js 18+
Python 3.10+ (for puller.py)
npm
Windows OS recommended
Google Chrome / Chromium
Installation

Clone the repository:

git clone <your-repo-url>
cd <your-folder>

Install Node.js dependencies:

npm install

Install Python dependencies:

pip install -r requirements.txt
Configuration
input/config.json

Controls API settings, proxy usage, captcha solving, and mail configuration.

Example:

{
  "clientKey": "YOUR_API_KEY",
  "apiBaseUrl": "https://api.example.com",
  "useAdb": false,
  "nopechaKey": "YOUR_NOPECHA_KEY",
  "useProxy": true
}
Key	Type	Description
clientKey	string	API key for mail/account provider
apiBaseUrl	string	Mail/account API base URL
useAdb	boolean	Enable ADB airplane reset
nopechaKey	string	NopeCHA captcha solver API key
useProxy	boolean	Enable or disable proxies
proxies.txt

One proxy per line.

Supported formats:

ip:port
ip:port:user:pass
http://ip:port
http://user:pass@ip:port
Mail Providers

Supports two mail modes:

1. Hotmail / Outlook API
Purchases mail accounts automatically
Fetches Epic Games OTP codes
Automatic retry handling
2. Custom Mail Server
IMAP mailbox support
Automatic mailbox creation
OTP extraction from incoming mails
Supports mail.boostcord.shop style servers
Captcha Solving

Integrated with NopeCHA extension.

Features:

Automatic hCaptcha solving
Chromium extension auto-download
API key integration
Automatic captcha detection
Running
node bot.js

Optional puller utility:

python puller.py
Workflow
Creates or purchases email accounts
Opens Epic Games registration
Fills account information automatically
Solves hCaptcha automatically
Fetches OTP code from mailbox
Verifies Epic Games account
Accepts EULA automatically
Claims Discord Nitro promotion
Saves successful accounts/promos
Output Structure
output/
├── success.txt
├── error_mails.txt

promo.txt
success.txt

Contains successfully generated/claimed accounts.

Format:

email:password
Notes
Stable residential proxies are recommended.
Duplicate accounts may be rejected by Epic Games.
Captcha solving requires a valid NopeCHA API key.
Proxies rotate automatically between threads.
Browser sessions are isolated per thread.
Invalid mail accounts are automatically replaced.
Failed OTP requests retry automatically.
Multi-threading improves generation speed significantly.
ADB reset can be enabled for mobile tethering workflows.
Disclaimer

This project is intended for educational and authorized usage only. Users are solely responsible for complying with Epic Games, Discord, and all applicable platform Terms of Service and applicable laws. The author assumes no liability for misuse.
