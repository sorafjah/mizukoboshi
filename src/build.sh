#!/bin/sh
# 使い方: npm i three esbuild してから sh src/build.sh
cd "$(dirname "$0")" && npx esbuild main.js --bundle --minify --format=esm --charset=utf8 --outfile=b.js --log-level=error && python3 - <<'P'
j=open('b.js').read().replace('</script','<\\/script')
open('../index.html','w').write(open('tpl.html').read().replace('/*JS*/',j))
P
rm -f b.js
