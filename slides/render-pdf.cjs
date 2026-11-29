// Render slides/deck.html to a 3-page PDF (1600x900 px pages) and PNG previews.
// Needs puppeteer:  npm i puppeteer  (or set NODE_PATH to a folder that has it)
const path = require('node:path');
const puppeteer = require('puppeteer');

(async () => {
  const dir = __dirname;
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 2 });
  await page.goto(`file://${path.join(dir, 'deck.html')}`, { waitUntil: 'networkidle0' });
  const overflow = await page.evaluate(() => [...document.querySelectorAll('.slide')].map((s, i) => {
    const bottom = Math.max(...[...s.querySelectorAll('*')].map((e) => e.getBoundingClientRect().bottom - s.getBoundingClientRect().top));
    return { slide: i + 1, contentBottom: Math.round(bottom), fits: bottom <= 900 };
  }));
  console.log(JSON.stringify(overflow));
  await page.pdf({ path: path.join(dir, 'CampusFest_Growth_Strategy_Priyanshu_Badal.pdf'), width: '1600px', height: '900px', printBackground: true, pageRanges: '1-3' });
  const slides = await page.$$('.slide');
  for (let i = 0; i < slides.length; i++) await slides[i].screenshot({ path: path.join(dir, `slide-${i + 1}.png`) });
  await browser.close();
  console.log('wrote PDF + PNG previews');
})();
