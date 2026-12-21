import sys
from PIL import Image, ImageStat
for f in sys.argv[1:]:
    im = Image.open(f).convert('RGB').crop((0,100,1280,560))  # skip HUD bands
    l = im.convert('L'); s = ImageStat.Stat(l)
    h = l.histogram(); dark = sum(h[:40])/sum(h)
    print(f.split('/')[-1], 'meanL %.1f' % s.mean[0], 'dark<40: %.0f%%' % (dark*100))
