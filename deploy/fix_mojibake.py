import codecs, sys

broken = "ظ†طµظپ ط¯ط³طھط©"
data = broken.encode("utf-8")
try:
    fixed = data.decode("cp1256")
    print("cp1256:", fixed)
except Exception as e:
    print("cp1256 fail:", e)
