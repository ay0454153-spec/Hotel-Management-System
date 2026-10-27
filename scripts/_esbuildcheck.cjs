const esbuild = require('esbuild'), fs = require('fs')
for (const f of process.argv.slice(2)) {
  try {
    esbuild.transformSync(fs.readFileSync(f, 'utf8'), { loader: 'jsx', sourcefile: f })
    console.log(f, 'OK')
  } catch (e) {
    console.log(f, 'FAIL')
    console.log(e.toString())
  }
}
