// Fix double-mojibake: stored text was produced when UTF-8 bytes were decoded as cp1256
// and re-saved. Reverse: map each stored char back to its cp1256 byte, then decode bytes as UTF-8.
const dec1256 = new TextDecoder('windows-1256');
const charToByte = new Map();
for (let b = 0; b < 256; b++) {
  const ch = dec1256.decode(Buffer.from([b]));
  if (!charToByte.has(ch)) charToByte.set(ch, b);
}
const fs = require('fs');
const text = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '');
const bytes = [];
for (const ch of text) {
  if (charToByte.has(ch)) bytes.push(charToByte.get(ch));
  else if (ch.codePointAt(0) < 128) bytes.push(ch.codePointAt(0));
  else console.log('UNMAPPED', JSON.stringify(ch));
}
console.log('fixed:', Buffer.from(bytes).toString('utf8'));
