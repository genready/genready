const { chromium } = require('playwright-chromium');
chromium.launch().then((b) => { console.log('CHROMIUM in the container: ok', b.version()); return b.close(); }).catch((e) => { console.log('CHROMIUM in the container: FAILED', e.message.slice(0, 300)); });
