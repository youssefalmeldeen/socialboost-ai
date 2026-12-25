#!/bin/sh
# Creates the test clips and photos.
set -e
cd "$1"
ff() { ffmpeg -y -v error "$@"; }
SRC="testsrc2=s=1920x1080:r=30:d=6"; TONE="sine=f=440:r=48000:d=6"
ff -f lavfi -i "$SRC" -f lavfi -i "$TONE" -c:v libx264 -preset veryfast -b:v 30M -minrate 30M -maxrate 30M -bufsize 30M -x264-params nal-hrd=cbr -pix_fmt yuv420p -c:a aac -b:a 192k -metadata location="+30.0444+031.2357/" big_1080p.mp4
ff -f lavfi -i "testsrc2=s=3840x2160:r=60:d=3" -f lavfi -i "sine=f=300:d=3" -c:v libx265 -preset ultrafast -crf 24 -x265-params log-level=error -pix_fmt yuv420p -tag:v hvc1 -c:a aac 4k60_hevc.mp4
ff -f lavfi -i "testsrc2=s=1080x1920:r=30:d=5" -f lavfi -i "sine=f=440:r=48000:d=5" -c:v libx264 -preset fast -crf 23 -maxrate 6M -bufsize 6M -pix_fmt yuv420p -c:a aac -b:a 128k ready_reel.mp4
ff -f lavfi -i "testsrc2=s=1280x720:r=30:d=4" -c:v libx264 -preset veryfast -pix_fmt yuv420p t.mp4 && ff -display_rotation 90 -i t.mp4 -c copy rotated.mov && rm t.mp4
# Portrait clip stored sideways, as phones do, with a white circle to reveal any stretching.
ff -f lavfi -i "color=c=0x203040:s=1920x1080:r=30:d=4,format=gray,geq=lum='if(lt(hypot(X-960,Y-540),300),235,60)',format=yuv420p" -c:v libx264 -preset veryfast -b:v 20M t.mp4 && ff -display_rotation 270 -i t.mp4 -c copy portrait_circle.mov && rm t.mp4
ff -f lavfi -i "testsrc2=s=1920x800:r=24:d=4,pad=1920:1080:0:140" -c:v libx264 -preset veryfast -pix_fmt yuv420p bars.mp4
ff -f lavfi -i "testsrc2=s=1920x1080:r=30:d=3" -vf "scale=out_color_matrix=bt709,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv,zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020:t=smpte2084:m=bt2020nc:r=tv,format=yuv420p10le" -c:v libx265 -preset ultrafast -crf 20 -x265-params "log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc" -color_primaries bt2020 -color_trc smpte2084 -colorspace bt2020nc -tag:v hvc1 hdr10.mov
ff -f lavfi -i "testsrc2=s=640x360:r=15:d=4" -f lavfi -i "sine=f=300:r=22050:d=4,volume=0.15" -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -b:v 600k -c:a libopus small_15fps.webm
ff -f lavfi -i "testsrc2=s=1920x1080:r=30:d=4" -vf "crop=1800:1000:60+30*sin(n/4):40+20*cos(n/3),noise=alls=22:allf=t" -c:v libx264 -preset veryfast -crf 18 -pix_fmt yuv420p shaky_noisy.mkv
ff -f lavfi -i "smptehdbars=s=1920x1080:r=30:d=4" -c:v libx264 -crf 10 -pix_fmt yuv420p -vf "scale=out_color_matrix=bt709:out_range=tv" -colorspace bt709 -color_primaries bt709 -color_trc bt709 colours.mp4
head -c 200000 big_1080p.mp4 > broken.mp4
echo "not media" > fake.mp4
python3 - <<'P'
from PIL import Image, ImageDraw
import numpy as np
rng = np.random.default_rng(1)
y, x = np.mgrid[0:3000, 0:4000]
a = np.stack([120 + 80 * np.sin(x / 90) * np.cos(y / 70), 100 + 90 * np.sin((x + y) / 160), 130 + 70 * np.cos(x / 40)], -1)
im = Image.fromarray(np.clip(a + rng.normal(0, 3, a.shape), 0, 255).astype("uint8")); d = ImageDraw.Draw(im)
for i in range(60): d.ellipse([i * 60, i * 45, i * 60 + 300, i * 45 + 300], outline=(255, 255, 255), width=4)
e = Image.Exif(); e[274] = 6; e[271] = "SecretCam"; e.get_ifd(0x8825)[1] = "N"; e.get_ifd(0x8825)[2] = (30.0, 2.0, 40.0)
im.save("photo_rotated_gps.jpg", quality=95, exif=e)
s = im.resize((1080, 1350), Image.LANCZOS); e2 = Image.Exif(); e2[271] = "SecretCam"
s.save("ready_photo.jpg", quality=90, exif=e2, comment=b"SecretComment", progressive=True)
open("ready_photo.jpg", "ab").write(b"MotionPhotoSecret")
im.resize((1600, 1200)).convert("RGBA").save("plain.png")
logo = Image.new("RGBA", (900, 900), (0, 0, 0, 0)); ImageDraw.Draw(logo).ellipse([100, 100, 800, 800], fill=(255, 80, 60, 255)); logo.save("logo_alpha.png")
im.resize((2400, 800)).save("wide.webp", quality=90, exif=e2)
P
