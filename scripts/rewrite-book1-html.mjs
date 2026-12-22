// Rewrites book1 source HTML figure URLs to optimized GitHub-hosted WebP assets.
// The raw semantic source is kept at tmp/book1-sample.original.html by the import tooling.
import fs from 'node:fs';import path from 'node:path';
const ROOT=path.resolve('.');
const original=path.join(ROOT,'tmp/book1-sample.original.html');
const rawFile=fs.existsSync(original)?original:path.join(ROOT,'data/book1/sample.html');
const srcFile=path.join(ROOT,'data/book1/sample.html');
let html=fs.readFileSync(rawFile,'utf8');
if(!fs.existsSync(original))fs.writeFileSync(original,html);
if(/\bsrc=["'][^"']*\.webp["']/.test(html)) throw new Error('Source already rewritten to webp; original backup missing');
const prefix='https://cdn.jsdelivr.net/gh/wyk-math-team/static@main/images/course/book1/figures/';
let n=0;html=html.replace(/\bsrc=(["'])assets\/figures\/([^"']+)\.png\1/g,(m,q,name)=>{n++;return 'src='+q+prefix+name+'.webp'+q;});
if(n!==341)throw new Error('Expected 341 PNG figure refs, converted '+n);
if(/assets\/figures\/|static@main\/images\/course\/book1\/figures\/[^"']+\.png/.test(html))throw new Error('Unconverted/local figure refs remain');
// Every figure is deferred; async decoding keeps scrolling smooth on long chapters.
let lazy=0;html=html.replace(/<img\b([^>]*?)>/gi,(m,attrs)=>{if(!/\bloading\s*=/.test(attrs)){attrs+=' loading="lazy"';lazy++;}if(!/\bdecoding\s*=/.test(attrs))attrs+=' decoding="async"';return '<img'+attrs+'>';});
if(lazy!==341)throw new Error('Expected lazy loading on 341 figures, got '+lazy);
// Full adapted source for extraction. assets/course/book1.html is the processed reader
// emitted by scripts/extract-book1-problems.py (solutions stripped, questions kept as placeholders).
fs.writeFileSync(srcFile,html,'utf8');fs.writeFileSync(path.join(ROOT,'data/book1/assets-cdn.html'),html,'utf8');
console.log('rewritten figure refs',n,'-> optimized WebP on GitHub jsDelivr; lazy images',lazy,'bytes',Buffer.byteLength(html));
