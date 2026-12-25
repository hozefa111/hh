#!/bin/bash
# Photos and real hands in another browser engine, then the table tests in that engine. Results go to the log.
E=$1; python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 &
sleep 1
if [ "$PART" != tests ]; then timeout 420 node .github/safari.cjs $E shots 2>&1 | cut -c1-600; tar c shots | base64 -w 4000 | sed 's/^/TOUR:/'; fi
if [ $E = webkit ] && [ "$PART" = tests ]; then mkdir -p online/testx; for t in practice open-tables table-care steady-table smooth-controls lobby-scroll compact-table table-feedback game-dialog card-playback card-double-tap final-bid room-cache pending-recovery cloud-socket-recovery score-kind; do
 sed -E "s/\{chromium\}=require\('playwright'\)/{webkit:chromium}=require('playwright')/;s/,?args:\[[^]]*\]//g;s/launch\(\{headless:true,\}\)/launch({headless:true})/" online/test/$t.browser.cjs > online/testx/$t.browser.cjs
 s=$(date +%s); timeout 150 node online/testx/$t.browser.cjs > $t.log 2>&1 && echo "SAFARI ok $t $(($(date +%s)-s))s" || { echo "SAFARI FAILED $t $(($(date +%s)-s))s"; grep -vE '^\s+at ' $t.log | head -c 900; echo; }; done; fi
exit 0
