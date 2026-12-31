#!/bin/sh
# sheet.sh dir t...  -> dir/m.png (2-column contact sheet)
d=$1; shift; i=""; for t in "$@"; do i="$i -i $d/t$t.png"; done; n=$#; f=""; k=0; while [ $k -lt $n ]; do f="$f[$k]scale=1120:-1[a$k];"; k=$((k+1)); done
l=""; k=0; while [ $k -lt $n ]; do [ $k -gt 0 ] && l="$l|"; x=0; [ $((k%2)) = 1 ] && x=w0; y=0; r=0; while [ $r -lt $((k/2)) ]; do [ $r = 0 ] && y=h0 || y="$y+h0"; r=$((r+1)); done; l="$l${x}_$y"; k=$((k+1)); done
a=""; k=0; while [ $k -lt $n ]; do a="$a[a$k]"; k=$((k+1)); done; ffmpeg -v error -y $i -filter_complex "$f${a}xstack=inputs=$n:layout=$l" $d/m.png
