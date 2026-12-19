# AgenticPages CLI demo for the README. Render with core/.github/vhs/render.sh (it sets up the CLI, a local demo
# server and the environment this tape expects) and writes .github/assets/demo.gif.

Require agenticpages

Set Shell "bash"
Set FontSize 20
Set Width 1200
Set Height 640
Set Padding 28
Set Theme "Catppuccin Mocha"
Set TypingSpeed 40ms
Set WindowBar Colorful
Set BorderRadius 10

Hide
Type `export PS1='\[\e[38;5;141m\]\$\[\e[0m\] '; cd "$DEMO_DIR"; clear`
Enter
Show

Sleep 600ms
Type "ls site"
Sleep 300ms
Enter
Sleep 1.2s

Type "agenticpages publish ./site --site hello-agent"
Sleep 400ms
Enter
Sleep 3.5s

Type `echo '<p>Edited by an agent.</p>' >> site/index.html`
Enter
Sleep 400ms

Type "ap publish ./site --site hello-agent"
Sleep 300ms
Enter
Sleep 3.5s

Type "ap versions list hello-agent"
Sleep 300ms
Enter
Sleep 2.5s

Type "ap versions rollback hello-agent --yes"
Sleep 300ms
Enter
Sleep 3.5s
