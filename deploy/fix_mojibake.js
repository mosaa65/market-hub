const broken = "ظ†طµظپ ط¯ط³طھط©";
const buf = Buffer.from(broken, "utf8");
for (const enc of ["cp1256", "cp1252", "latin1"]) {
  try {
    console.log(enc + ":", buf.toString(enc));
  } catch (e) {
    console.log(enc + ": fail");
  }
}
// reverse check: original 'نصف دستة' -> utf8 bytes read as cp1256
const orig = Buffer.from("نصف دستة", "utf8");
console.log("orig->cp1256:", orig.toString("latin1"));
