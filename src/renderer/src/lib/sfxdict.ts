import type { SfxFeel } from '../../../shared/types'

/**
 * Common manga sound effects and usual English lettering, written for this app. One entry per line group:
 * katakana=ENGLISH/ALTERNATIVE. Used offline to recognise and letter SFX, and to offer alternatives.
 */
const TABLE: Record<SfxFeel, string> = {
  impact: `
ドン=BOOM/BAM/THUD ドーン=BOOM/DUUN ドドン=BA-BOOM/TA-DAH ドカン=KABOOM/BLAM ドカーン=KABOOM ドガン=KRAKOOM ドガッ=WHAM/SMASH ドゴッ=THWACK/SLAM ドゴォ=WHAM
ドッ=THUD/BURST ドドド=RUMBLE/DOOM ドスッ=STAB/THUNK ドスン=THUMP ドサッ=FLOP/THUD ドタン=THUMP ドタドタ=STOMP STOMP ドタバタ=SCRAMBLE ドバッ=GUSH/SPLASH ドロン=POOF ドキッ=BA-DUMP/JOLT ドキン=BA-DUMP ドクン=BA-DUMP/THROB
バン=BANG/BAM バーン=BANG/TA-DAH ババン=TA-DAH バババ=RATATAT バキッ=CRACK/SNAP バキバキ=CRACKLE バコッ=WHACK バシッ=SMACK/WHAP バシャ=SPLASH バタン=SLAM バタッ=COLLAPSE/THUD バタバタ=FLAP FLAP/PATTER バチッ=ZAP/SNAP バチバチ=CRACKLE/SIZZLE バチン=SNAP/SLAP バリッ=RIP/CRUNCH バリバリ=CRACKLE/CRUNCH バサッ=FWAP/FLAP バッ=FWIP/WHOOSH バシュ=FWOOSH
ガン=CLANG/BONK ガーン=SHOCK/GONG ガガーン=SHOCK ガガガ=RATATAT/GRIND ガキン=CLANG/CLINK ガキッ=CLANK ガシッ=GRAB/CLAMP ガシーン=CLANG/CLUNK ガシャ=CLATTER/CRASH ガシャン=CRASH/SMASH ガシャーン=CRASH ガシガシ=SCRUB SCRUB ガタッ=CLATTER/JOLT ガタン=CLUNK ガタガタ=RATTLE/SHAKE ガチャ=CLICK/CLACK ガチャン=CLANK/SLAM ガチャガチャ=RATTLE ガチガチ=CHATTER ガツン=BONK/WHAM ガツガツ=CHOMP CHOMP ガバッ=JUMP/FWUP ガブッ=CHOMP ガラッ=SLIDE/RATTLE ガラガラ=RATTLE/CLATTER ガクッ=SLUMP/JERK ガクガク=TREMBLE ガッ=GRAB/WHAM ガオー=ROAR
ギャー=AAAGH ギャアア=GYAAAH ギュッ=SQUEEZE/CLENCH ギュン=ZOOM ギラッ=GLINT/GLARE ギラギラ=GLARE ギロッ=GLARE ギリギリ=GRIND ギン=GLARE/CLANG
グサッ=STAB グシャ=CRUNCH/SQUASH グワッ=GWAH/LUNGE グイッ=YANK/TUG グッ=CLENCH/GRIP グググ=STRAIN グラグラ=WOBBLE/SHAKE グラッ=SWAY/LURCH
ゴゴゴ=RUMBLE ゴォォ=ROAR/FWOOO ゴン=BONK/CLUNK ゴツン=BONK ゴロゴロ=RUMBLE/ROLL ゴッ=WHAM ゴクッ=GULP ゴクン=GULP
ズン=THOOM/DOOM ズーン=GLOOM/DOOM ズドン=BOOM/KABLAM ズバッ=SLASH ズザッ=SKID ズザザ=SKIIID ズキッ=THROB/STING ズキズキ=THROB THROB ズキュン=SMITTEN/BANG ズガン=BLAM ズルッ=SLIP ズガガガ=RATATAT
ザッ=STEP/FWSH ザシュ=SLASH ザクッ=STAB/CRUNCH ザザ=RUSTLE/STATIC ザバッ=SPLASH ザバーン=SPLAAASH ザパーン=SPLAAASH ジャキン=SHING/CHAK ジャーン=TA-DAH ジャジャーン=TA-DAAAH ジャン=TA-DAH
ダン=BAM/STOMP ダッ=DASH ダダダ=DASH/STOMP ダーン=BAAANG ダンッ=SLAM
パン=BANG/CLAP パーン=BANG/POP パリン=CRASH/SHATTER パシッ=CATCH/SMACK パシャ=CLICK/SPLASH パチン=SNAP/CLICK パチパチ=CLAP CLAP/CRACKLE パキッ=SNAP/CRACK パカッ=POP OPEN/SPLIT パッ=FLASH/FWIP
ビシッ=SNAP/JAB ビシャ=SPLAT/CRASH ビリビリ=ZAP/TINGLE ビリッ=RIP/ZAP ビュン=ZOOM/WHOOSH ビュッ=FWISH ビクッ=TWITCH/FLINCH ビクビク=TREMBLE ビキッ=CRACK/TWITCH ビーッ=BEEEP
ブン=SWING/WHOOSH ブンブン=SWISH SWISH/BUZZ ブチッ=SNAP/RIP ブハッ=PFFT/BWAH ブワッ=FWOOSH/GUSH ブーン=VROOM/BUZZ ブッ=PFFT/SPLURT ブシュ=SPURT ブオオ=VROOOM
ベキッ=CRACK/SNAP ベシッ=SMACK/WHAP ベチッ=SLAP ベチャ=SPLAT ボキッ=CRACK/SNAP ボカッ=BONK/BOP ボカン=KABOOM/BLANK ボコッ=THWACK/BONK ボコボコ=POW POW/BUBBLE ボフッ=POOF/FLUMP ボン=BOOM/POOF ボッ=FWOOSH/BLUSH ボトッ=PLOP/THUD
キィン=CLANG/ZING キーン=RIIING/VWEEE キン=CLINK キンッ=CLINK キキキ=SCREECH キキッ=SCREECH キャー=EEEK/KYAAA キラーン=GLINT/BLING カキン=CLANG カーン=CLANG/DING カッ=FLASH/GLARE
シャキン=SHING シャキーン=SHIIING シュバッ=FWOOSH シュッ=FWIP/SWISH シュン=ZIP/DROOP シュウウ=HISS/FSSSH シュゴォ=FWOOOSH ヒュン=WHIZ/FWIP ヒュッ=FWIP
ワッ=WAAAH/ROAR ワアア=CHEER/WAAAH ワァァ=CHEER/WAAAH ワー=WAAAH ウオオ=RAAAH ウオオオ=ROOOAR オオオ=OOOOH/ROAR メキッ=CRUNCH/CRACK メキメキ=CREAK CRACK メラメラ=BLAZE/BURN`,
  chunky: `
ポン=PAT/POP/POOF ポンポン=PAT PAT ポーン=TOSS/BOING ポカッ=BOP ポカポカ=BOP BOP/WARM ポカン=GAPE/BLANK ポカーン=GAPE ポイ=TOSS ポイッ=TOSS ポトッ=PLOP ポタポタ=DRIP DRIP ポタッ=DRIP ポチャン=PLOP ポリポリ=SCRATCH/MUNCH ポキッ=SNAP ポチッ=CLICK ポロッ=PLOP/SLIP ポロポロ=SOB/DRIP DRIP ポロリ=DROP ポッ=BLUSH ポヨン=BOING
プッ=PFFT/SNRK プクー=POUT/PUFF プク=POUT プクッ=PUFF プンプン=FUME/HMPH プイ=HMPH プイッ=HMPH プルプル=TREMBLE/WOBBLE プニ=SQUISH プニプニ=SQUISHY プシュ=PSSHT プツン=SNAP プスッ=PRICK/JAB プラプラ=DANGLE プーン=BZZZ/STINK プ〜ン=BZZZ
ペコ=BOW ペコッ=BOW ペコリ=BOW ペコペコ=BOW BOW/HUNGRY ペタ=STICK/PAT ペタペタ=PAT PAT/SLAP ペシッ=WHAP ペチッ=SLAP ペチペチ=PAT PAT ペラペラ=BLAH BLAH ペラッ=FLIP ペロッ=LICK ペロリ=LICK/SLURP ペロペロ=LICK LICK
ピョン=HOP/BOING ピョーン=BOIIING ピョンピョン=HOP HOP ピコピコ=BLEEP BLOOP/WIGGLE ピコーン=DING ピコン=PING/DING ピンポーン=DING DONG ピンポン=DING DONG ピロリン=DA-DING ピロン=PING/DING ピッ=BEEP/BIP ピピピ=BEEP BEEP ピーッ=TWEEET/BEEEP ピー=TWEEET ピキッ=TWITCH/CRACK ピキーン=FREEZE/PING ピクッ=TWITCH ピクピク=TWITCH TWITCH ピタッ=FREEZE/STICK ピシッ=CRACK/STIFF ピシャ=SLAM/SPLASH ピカッ=FLASH ピカピカ=SHINY/SPARKLE ピカー=SHIIINE ピューン=ZOOOM ピュー=WHOOSH/FWEEE ピッタリ=PERFECT FIT
モグモグ=MUNCH MUNCH/CHEW モグ=MUNCH モフ=FLUFF モフモフ=FLUFFY モフッ=FLOOF モヤモヤ=HAZY/UNEASY モジモジ=FIDGET モミモミ=RUB RUB/KNEAD モリモリ=MUNCH/PUMPED ムシャムシャ=MUNCH MUNCH ムッ=HMPH/GRR ムスッ=SULK/GRUMP ムカッ=GRR/IRK ムカムカ=GRRR ムニュ=SQUISH ムギュ=SQUEEZE/SQUISH ムクッ=RISE ムズムズ=ITCHY/TWITCH ムフフ=HEH HEH
パクッ=CHOMP/NOM パク=NOM パクパク=NOM NOM パタパタ=FLAP FLAP/PATTER パタン=CLICK/SHUT パタッ=FLOP パフ=POOF パチ=BLINK/CLICK パチクリ=BLINK BLINK パチッ=BLINK/SNAP パラパラ=FLIP FLIP/PATTER パラッ=FLIP パリパリ=CRUNCH CRUNCH パンパン=CLAP CLAP/PAT PAT パンッ=CLAP/BANG
ガヤガヤ=CHATTER ワイワイ=CHATTER/CHEER ワクワク=EXCITED/GIDDY ワナワナ=SHAKE SHAKE ワンワン=WOOF WOOF ニャー=MEOW ニャッ=MEW ゲラゲラ=HA HA HA ゲホッ=COUGH ゲホゲホ=COUGH COUGH ゴホッ=COUGH ゴホン=AHEM ゴシゴシ=SCRUB SCRUB ゴソゴソ=RUMMAGE/RUSTLE ゴソッ=RUSTLE グー=GROWL グゥ=GROWL グゥゥ=GROWL グーグー=ZZZ/SNORE グビグビ=GLUG GLUG グビッ=GULP グルグル=SPIN/SWIRL グルル=GRRR グリグリ=GRIND/NOOGIE グニャ=SQUISH/BEND グスッ=SNIFF グスン=SNIFFLE
コン=TAP/BONK コンコン=KNOCK KNOCK コンッ=TOK コツン=TAP/BONK コツコツ=TAP TAP/CLACK コトッ=CLINK/TAP コトン=CLUNK コロコロ=ROLL ROLL コロン=ROLL コクッ=NOD コクコク=NOD NOD コクリ=NOD コチョコチョ=TICKLE ジャラ=JINGLE ジャララ=JINGLE/CLATTER ジャラジャラ=JINGLE JANGLE ジャブジャブ=SPLASH SPLASH ジャー=FSHHH ジュー=SIZZLE ジュワ=SIZZLE ジューッ=SIZZLE ジタバタ=FLAIL ジリリ=BRRRING ジロジロ=STARE ジロッ=GLARE ジワ=WELL UP/OOZE ジーッ=STARE ジー=STARE ジィ=STARE ジッ=STARE
ドヤ=SMUG ドヤァ=SMUG ドヤッ=SMUG デレデレ=SMITTEN デレ=SMITTEN デロ=OOZE デーン=TA-DAH デデン=TA-DAH テクテク=TROT TROT テカテカ=SHINY トントン=TAP TAP/KNOCK KNOCK トン=TAP/PAT トコトコ=TROT TROT トテトテ=PITTER PATTER トボトボ=TRUDGE チーン=DING/DEFEATED チン=DING チュッ=SMOOCH/KISS チュー=SMOOCH/SLURP チュンチュン=CHIRP CHIRP チョン=POKE チョキン=SNIP チョキチョキ=SNIP SNIP チリン=JINGLE チリンチリン=JINGLE JINGLE チャリン=CHING/CLINK チャプ=SPLISH チャキ=CHAK チクッ=PRICK/STING チクチク=PRICKLE チクタク=TICK TOCK チラッ=GLANCE/PEEK チラ=PEEK チラチラ=PEEK PEEK
タッ=TAP/DASH タタタ=TAP TAP TAP/DASH タプタプ=JIGGLE ツルッ=SLIP ツルツル=SLIPPERY/SMOOTH ツン=POKE/HMPH ツンツン=POKE POKE ツーン=HMPH ツカツカ=STRIDE カチッ=CLICK カチャ=CLICK/CLACK カチャカチャ=CLATTER/CLICK CLICK カチカチ=CLICK CLICK/TICK TICK カチン=CLINK/IRK カタカタ=CLATTER/CLACK CLACK カタッ=CLACK カタン=CLUNK カラン=CLINK/JINGLE カランカラン=JINGLE JINGLE カラカラ=RATTLE/CLATTER カリカリ=SCRIBBLE/CRUNCH カキカキ=SCRIBBLE カプッ=CHOMP カポーン=CLONK カンカン=CLANG CLANG カッカッ=CLACK CLACK カァ=CAW/BLUSH カーカー=CAW CAW`,
  rough: `
ゾッ=SHUDDER/CHILL ゾクッ=SHIVER ゾクゾク=SHIVER/THRILL ゾワッ=CREEPY/SHUDDER ゾワゾワ=CRAWL/SHIVER ゾロゾロ=SHUFFLE/SWARM ズズ=CREEP/SLURP ズズズ=CREEP/SLURP ズルズル=DRAG/SLURP ズリズリ=DRAG ズシッ=HEAVY ズシン=THOOM ズブ=SINK ズブズブ=SINK ズラッ=LINED UP ズラリ=LINED UP ズイッ=LEAN/LOOM ズイ=LEAN ズカズカ=STOMP STOMP
ザワ=MURMUR/STIR ザワザワ=MURMUR/RUSTLE ザワッ=STIR/GASP ザラザラ=SCRATCHY/ROUGH ザーッ=FSHHHH/POUR ザアア=FSHHHH ザー=FSHHHH ザクザク=CRUNCH CRUNCH ゼエゼエ=PANT PANT/WHEEZE ゼェゼェ=PANT PANT ハァハァ=PANT PANT ハアハア=PANT PANT ハァ=SIGH/HAAH ハア=SIGH ハッ=GASP/HA ハハハ=HA HA HA ヒイイ=EEEK ヒィ=EEEK ヒイ=EEEK ヒヒヒ=HEE HEE HEE ヒリヒリ=STING ヒクッ=TWITCH/HIC ヒクヒク=TWITCH TWITCH
ガリッ=CRUNCH/SCRATCH ガリガリ=SCRATCH SCRATCH/CRUNCH ガサッ=RUSTLE ガサガサ=RUSTLE RUSTLE ガササ=RUSTLE ガルル=GRRR ギシッ=CREAK ギシギシ=CREAK CREAK ギィ=CREEEAK ギイイ=CREEEAK ギギギ=CREEEAK/STRAIN ギーッ=CREEEAK ギクッ=GULP/JOLT ギクシャク=AWKWARD ギャーギャー=SCREECH/BICKER ギャハハ=BWA HA HA グツグツ=BUBBLE グチャ=SQUELCH グチャグチャ=SQUISH/MESS グチュ=SQUELCH ゲッ=GEH/UGH ゲソッ=HAGGARD
ジワジワ=CREEP/OOZE ジワッ=WELL UP/SEEP ジリジリ=INCH CLOSER/SIZZLE ジリッ=EDGE ジャリ=CRUNCH ジトッ=GLOWER/CLAMMY ジト=GLOWER ジジジ=BZZZT/BUZZ ドロッ=OOZE ドロドロ=GOOP/OOZE ドロリ=OOZE ドヨーン=GLOOM ドヨン=GLOOM ドンヨリ=GLOOM ドクドク=THROB/GUSH ヌッ=LOOM ヌゥ=LOOM ヌル=SLIMY ヌルヌル=SLIMY ヌメ=SLIMY ネチャ=STICKY ネバネバ=STICKY ノソノソ=LUMBER ノソッ=LUMBER ニタ=LEER ニタッ=LEER ニタニタ=LEER ニヤ=SMIRK/GRIN ニヤッ=SMIRK ニヤリ=SMIRK/GRIN ニヤニヤ=GRIN/SMIRK
ウネウネ=WRIGGLE ウゴウゴ=SQUIRM ウジャウジャ=SWARM ウヨウヨ=SWARM ウロウロ=PACE/WANDER ウズウズ=ITCHING TO ウッ=URK/UGH ウウ=UGH ウワ=WHOA ウップ=URP オエ=BLEGH オロオロ=PANIC/FLUSTER オドオド=TIMID アワアワ=PANIC アタフタ=PANIC イライラ=IRRITATED/GRRR カサカサ=RUSTLE/SKITTER カサッ=RUSTLE カイカイ=SCRATCH SCRATCH/ITCHY カユカユ=ITCHY カユーン=ITCHYYY カユ=ITCHY ポリ=SCRATCH ワシャワシャ=RUFFLE ワラワラ=SWARM ワサワサ=RUSTLE メソメソ=SOB SOB ヨロッ=STAGGER ヨロヨロ=STAGGER/WOBBLE フラフラ=WOBBLE/DIZZY フラッ=SWAY/FAINT ブルッ=SHIVER ブルブル=TREMBLE/BRRR ブツブツ=MUTTER MUTTER ブクブク=BUBBLE/GLUB ブブブ=BZZZ ブー=BOO/BZZZ ブヒ=OINK ボロボロ=TATTERED/SOB ボソッ=MUTTER ボソボソ=MUTTER ボリボリ=SCRATCH/CRUNCH ボタボタ=DRIP DRIP ボーボー=BLAZE`,
  soft: `
シーン=SILENCE シーーン=SILENCE シーッ=SHHH シン=SILENCE シクシク=SOB SOB シトシト=DRIZZLE シャカシャカ=SHAKA SHAKA シャラン=JINGLE シャッ=SWISH シャー=HISS/FSHHH シュー=HISS/PSSSH シュル=SLITHER/UNWIND シュルシュル=UNWIND/SLITHER シュルル=WHIRL シュタッ=LAND/TAP シオシオ=WILT シュンシュン=WHISTLE ショボン=DROOP/GLUM ショボーン=GLUM ショボショボ=DROOP ションボリ=DROOP/GLUM
キラ=TWINKLE/GLINT キラッ=GLINT/SPARKLE キラキラ=SPARKLE/GLITTER キラリ=GLINT キョロキョロ=LOOK AROUND/GLANCE キョトン=BLINK/HUH キュン=HEART SKIP/BA-DUMP キュンキュン=SWOON キュ=SQUEEZE/SQUEAK キュッ=SQUEEZE/TUG キュー=SQUEAK キリッ=SHARP/SERIOUS キャッ=EEK キャッキャッ=GIGGLE キャハハ=HA HA HA キィ=CREAK キー=SCREECH キコキコ=SQUEAK SQUEAK クイッ=TUG/TILT クイ=TUG クスッ=GIGGLE/HEH クスクス=GIGGLE/TEE HEE クス=GIGGLE クルッ=TURN/TWIRL クルクル=SPIN/TWIRL クルリ=TWIRL クンクン=SNIFF SNIFF クン=SNIFF クシャ=CRUMPLE/RUFFLE クラクラ=DIZZY クラッ=DIZZY クゥ=WHIMPER クチャクチャ=CHEW CHEW クッ=KEH/HEH
スッ=ZIP/FWIP/SLIP スッスッ=SWISH SWISH スー=FSSS/INHALE スゥ=INHALE/FADE スースー=ZZZ/SNOOZE スヤスヤ=ZZZ/SNOOZE スヤ=ZZZ スタスタ=STRIDE/TAP TAP スタッ=LAND/TAP スポッ=POP/PLOP スパッ=SLICE スパスパ=SLICE SLICE/PUFF スリスリ=NUZZLE/RUB スリ=NUZZLE スルッ=SLIP スルスル=SLIDE ススス=SLIDE/SIDLE スン=SNIFF/DEADPAN スンスン=SNIFF SNIFF スクッ=STAND/RISE スカッ=WHIFF/MISS ズイズイ=NUDGE NUDGE
サッ=SWISH/FWIP ササッ=SWISH/SCURRY サササ=SCURRY サー=FSHHH/PALE サーッ=PALE/FSHHH サラサラ=RUSTLE/SILKY サラッ=SWISH/SMOOTH サワサワ=RUSTLE/STROKE サワ=RUSTLE サク=CRUNCH サクサク=CRUNCH CRUNCH セカセカ=BUSTLE ソッ=GENTLY/SOFTLY ソー=SNEAK/CREEP ソーッ=SNEAK/CREEP ソワソワ=FIDGET/RESTLESS ソロソロ=TIPTOE ソロリ=TIPTOE
ニコ=SMILE ニコッ=SMILE/BEAM ニコニコ=SMILE/BEAM ニコリ=SMILE ニッ=GRIN ニヒ=HEH ニョキ=SPROUT/POP ニュッ=POP OUT ヌクヌク=COZY/SNUG ナデナデ=PAT PAT ナデ=PAT ノビ=STRETCH ノビー=STREEETCH ノロノロ=PLOD ノンビリ=RELAX
ヒソ=WHISPER/PSST ヒソヒソ=WHISPER WHISPER/PSST PSST ヒソッ=WHISPER ヒラ=FLUTTER ヒラヒラ=FLUTTER ヒラリ=FLUTTER/DODGE ヒョイ=SCOOP/HOP ヒョイッ=SCOOP/HOP ヒョコ=PEEK/POP ヒョコッ=PEEK/POP ヒョコヒョコ=HOBBLE ヒュー=WHOOSH/FWEEE ヒュウ=WHOOSH ヒュウウ=WHOOOSH ヒュルル=FWEEE/WHISTLE ヒューン=ZOOM ヒタ=PAT/PLIP ヒタヒタ=PAD PAD ヒック=HIC ヒヤッ=CHILL ヒヤ=CHILL ヒヤヒヤ=NERVOUS ヒンヤリ=CHILLY
フワ=FLOAT/WAFT フワッ=FLOAT/FLUTTER フワフワ=FLUFFY/FLOAT フワリ=FLOAT フー=PHEW/WHOO フゥ=PHEW フーッ=PHEW/HISS フウ=PHEW フーフー=BLOW BLOW/HUFF HUFF フッ=HEH/FADE フフ=HEH HEH/TEE HEE フフフ=HEH HEH HEH フン=HMPH フンッ=HMPH フンフン=HMM HMM/SNIFF フンス=HMPH/HUFF フリフリ=WAG WAG/SWAY フルフル=TREMBLE/SHAKE フニ=SQUISH フニャ=LIMP/MELT フサフサ=FLUFFY フム=HMM フムフム=I SEE/MM-HMM フイッ=TURN AWAY フシュー=PSSSH
ホッ=PHEW/RELIEF ホカホカ=STEAMY/WARM ホワホワ=FLOATY/WARM ホワ=WARM ホワーン=DREAMY ホンワカ=WARM AND FUZZY ホウ=OHO ホロリ=TEAR/SNIFF ホーホケキョ=TWEET ポワ=DREAMY/GLOW ポワポワ=DREAMY ポワーン=DREAMY ポツン=ALONE ポツーン=ALL ALONE ポツ=PLIP/DRIP ポツポツ=PITTER PATTER ポツリ=MUTTER/PLIP パァ=BEAM/GLOW パアア=BEAM/GLOW パァァ=BEAM/GLOW パアッ=BEAM/LIGHT UP ポー=DAZED/BLUSH ポーッ=DAZED/BLUSH ボー=DAZED ボーッ=DAZED/SPACE OUT ボケー=DAZED
トロ=MELT/OOZE トロッ=MELT トロン=DROWSY トロトロ=MELTY トク=GLUG/THUMP トクトク=GLUG GLUG/BA-DUMP トクン=BA-DUMP トクントクン=BA-DUMP BA-DUMP ドキドキ=BA-DUMP BA-DUMP ドギマギ=FLUSTERED ムニャムニャ=MUMBLE/ZZZ ムニャ=MUMBLE ウトウト=NOD OFF ウツラウツラ=DOZE ウフフ=TEE HEE ウキウキ=GIDDY/HAPPY ウットリ=ENTRANCED/SWOON ウルウル=TEARY/SNIFFLE ウル=TEARY ウンウン=NOD NOD ウーン=HMMM ルンルン=LA LA LA ルン=LA-LA ランラン=LA LA LA ラララ=LA LA LA ルルル=BRRRING/LA LA LA プルルル=BRRRING プルル=BRRRING リーン=RIIING/DING リンリン=RING RING/CHIRP ミーンミーン=CICADA BUZZ ミンミン=CICADA BUZZ メロメロ=SMITTEN ユラ=SWAY ユラユラ=SWAY/FLICKER ユラリ=SWAY/LOOM ユサユサ=SHAKE SHAKE/JIGGLE ヨシヨシ=THERE THERE/PAT PAT ヨチヨチ=TODDLE ヨジヨジ=CLIMB エヘヘ=HEH HEH エッヘン=AHEM/PROUD エヘン=AHEM アハハ=AHA HA HA テヘ=TEE HEE テヘペロ=TEE HEE テレ=BLUSH テレテレ=BASHFUL イチャイチャ=FLIRT FLIRT イソイソ=EAGERLY ギュー=HUUUG/SQUEEZE ギュウウ=SQUEEEZE ギュウ=HUG/SQUEEZE ガックリ=SLUMP/DROOP グッタリ=EXHAUSTED グデー=LAZE グダグダ=LAZE チャポン=PLOP チョコン=PERCH/SIT チョロ=TRICKLE チョロチョロ=TRICKLE/SCURRY チビチビ=SIP SIP ズズー=SLUUURP ゴロ=ROLL/FLOP ゴロン=FLOP/ROLL ゴロリ=FLOP`
}

export interface SfxEntry {
  kana: string
  english: string[]
  feel: SfxFeel
}

/** Katakana only, one long mark, no trailing small tsu or marks: the form entries are compared in. */
export function normalizeSfx(s: string): string {
  return s
    .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[〜～─―—\-]/g, 'ー')
    .replace(/[^\u30a1-\u30faー]/g, '')
    .replace(/ー+/g, 'ー')
    .replace(/[ッー]+$/, '')
}

const entries = new Map<string, SfxEntry>()
for (const [feel, table] of Object.entries(TABLE) as [SfxFeel, string][]) {
  // An entry's English may contain spaces, so split before each katakana word and "=".
  for (const part of table.trim().split(/\s+(?=[\u30a1-\u30faー〜]+=)/)) {
    const [kana, english] = part.split('=')
    const key = normalizeSfx(kana)
    if (key && english && !entries.has(key)) entries.set(key, { kana, english: english.split('/'), feel })
  }
}
export const sfxCount = entries.size

/** ゴゴゴゴゴ and ゴゴゴ are the same effect: shorten a repeated unit to three (one kana) or two (longer) times. */
function squash(k: string): string {
  for (let u = 1; u <= k.length / 2; u++) {
    const unit = k.slice(0, u)
    if (k.length % u === 0 && unit.repeat(k.length / u) === k) return unit.repeat(Math.min(k.length / u, u === 1 ? 3 : 2))
  }
  return k
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return row[b.length]
}

/** Look an effect up by its reading; with `fuzzy`, one misread kana in a word of three or more is forgiven. */
export function lookupSfx(reading: string, fuzzy = false): SfxEntry | null {
  const k = normalizeSfx(reading)
  if (!k) return null
  const sq = squash(k)
  const hit = entries.get(k) ?? entries.get(sq) ?? entries.get(k.replace(/ー/g, '')) ?? entries.get(sq.slice(0, Math.ceil(sq.length / 2)).repeat(2))
  if (hit || !fuzzy || k.length < 3) return hit ?? null
  let best: SfxEntry | null = null
  let ties = 0
  for (const [key, e] of entries) {
    if (Math.abs(key.length - k.length) > 1 || key.length < 3) continue
    if (distance(key, k) === 1) {
      best ??= e
      ties++
    }
  }
  // Several words one letter away: guessing would be a coin toss.
  return ties === 1 ? best : null
}

/** Enough of a word that an offline reading can be trusted (ビッ or ド alone is usually a misread fragment). */
export const isFirmReading = (reading: string): boolean => normalizeSfx(reading).length >= 2 || /^(.)\1+[ッっー]?$/.test(reading.trim())

/** Does this reading look like a sound effect at all (short, kana only)? */
export function looksLikeSfx(reading: string): boolean {
  const s = reading.replace(/[\s．.…・!！?？、。「」〜～ー♪♡]/g, '')
  return s.length > 0 && s.length <= 10 && /^[\u3041-\u3096\u30a1-\u30fa]+$/.test(s)
}
