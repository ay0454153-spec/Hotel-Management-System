const s=require('fs').readFileSync('electron/main.js','utf8');
console.log(s.split('\n').slice(485,640).join('\n').replace(/\r/g,''));
