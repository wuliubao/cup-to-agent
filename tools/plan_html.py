"""把 docs/plan.md 变成能看的 plan.html。改完方案跑一遍：python3 tools/plan_html.py
只认方案里用到的写法：标题、段落、两种列表、表格、代码块、粗体、行内代码、链接。"""
import html, os, re
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
src = open(os.path.join(ROOT, 'docs', 'plan.md'), encoding='utf-8').read().split('\n')
route = open(os.path.join(ROOT, 'armviz', 'route.js'), encoding='utf-8').read()
HREF = {int(n): h for n, h in re.findall(r"\{n:(\d+),[^}]*?href:'([^']+)'", route)}      # 做好的层
LEC = {n: l for n, l in re.findall(r"\{n:(\d+),[^}]*?l:'([^']+)'", route)}


def inline(s):
    s = html.escape(s, quote=False)
    keep = []
    s = re.sub(r'`([^`]+)`', lambda m: keep.append(f'<code>{m.group(1)}</code>') or f'\x00{len(keep) - 1}\x00', s)
    s = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', lambda m: f'<a href="{m.group(2).replace("../", "")}">{m.group(1)}</a>', s)
    s = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', s)
    return re.sub('\x00(\\d+)\x00', lambda m: keep[int(m.group(1))], s)


def paint(code):                                    # 代码块：只把注释调暗、把“看想做”点亮
    out = []
    for l in code:
        i = l.find('#'); a, b = (l[:i], l[i:]) if i >= 0 else (l, '')
        a = re.sub(r'(看|想|做|拆|动手|验收|叫人|不发)(?=\()', r'<i>\1</i>', html.escape(a, quote=False)); out.append(a + (f'<span>{html.escape(b, quote=False)}</span>' if b else ''))
    return '<pre>' + '\n'.join(out) + '</pre>'


body, toc, i, title = [], [], 0, ''
while i < len(src):
    l = src[i]
    if not l.strip(): i += 1; continue
    if l.startswith('```'):
        j = i + 1
        while not src[j].startswith('```'): j += 1
        body.append(paint(src[i + 1:j])); i = j + 1; continue
    m = re.match(r'(#+) (.*)', l)
    if m:
        k, t = len(m.group(1)), m.group(2)
        if k == 1: title = t; i += 1; continue
        n = re.match(r'第(\d+)层 (.*)', t); idn = f'l{n.group(1)}' if n else 'sum' if t.startswith('汇总层') else 'branch' if t == '支线' else f's{len(toc)}'
        if n:
            v = int(n.group(1)); live = v in HREF
            tag = f'<a class="go" href="{HREF[v]}">打开这一页</a>' if live else '<span class="soon">还没做</span>'
            body.append(f'<h2 id="{idn}" class="lay"><b>第{v}层</b><span>{inline(n.group(2))}</span><em>{LEC.get(str(v), "")}</em>{tag}</h2>'); toc.append((idn, f'{v}　{n.group(2)}', live, True))
        else: body.append(f'<h{k} id="{idn}">{inline(t)}</h{k}>'); toc.append((idn, t, False, False))
        i += 1; continue
    if l.startswith('|'):
        rows = []
        while i < len(src) and src[i].startswith('|'): rows.append([c.strip() for c in src[i].strip().strip('|').split('|')]); i += 1
        head, rest = rows[0], rows[2:]; num = all(re.match(r'^[−\d.,%～~ 圈回步度厘毫米秒]*$', c) for r in rest for c in r[1:])
        wide = len(head) >= 6 and not num
        body.append(f'<div class="tb{" w" if wide else ""}"><table{" class=num" if num else ""}><thead><tr>' + ''.join(f'<th>{inline(c)}</th>' for c in head) + '</tr></thead><tbody>' + ''.join('<tr>' + ''.join(f'<td>{inline(c)}</td>' for c in r) + '</tr>' for r in rest) + '</tbody></table></div>'); continue
    m = re.match(r'(- |\d+\. )', l)
    if m:
        kind = 'ul' if l.startswith('- ') else 'ol'; it = []
        while i < len(src) and re.match(r'(- |\d+\. )', src[i]): it.append(re.sub(r'^(- |\d+\. )', '', src[i])); i += 1
        body.append(f'<{kind}>' + ''.join(f'<li>{inline(x)}</li>' for x in it) + f'</{kind}>'); continue
    body.append(f'<p{" class=date" if re.match(r"^[A-Z][a-z]{2} [0-9]+, 20", l) else ""}>{inline(l)}</p>'); i += 1

nav = ''.join(f'<a href="#{a}" class="{"n" if lay else "s"}{" on" if live else ""}">{html.escape(t)}</a>' for a, t, live, lay in toc)
CSS = '''
html{scroll-behavior:smooth;scroll-padding-top:20px}
.wrap{max-width:1180px;margin:0 auto;display:grid;grid-template-columns:230px minmax(0,1fr);gap:clamp(24px,4vw,64px);padding:clamp(24px,4vw,56px) max(4vw,16px,env(safe-area-inset-left,0px)) 80px}
.toc{position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto;padding:16px 0 32px;scrollbar-width:thin;scrollbar-color:#1E293B transparent}
.toc a{display:block;padding:5px 10px 5px 14px;color:var(--mute);text-decoration:none;font-size:14.5px;border-left:2px solid #14203A}
.toc a.on{color:var(--acc)}.toc a:hover{color:var(--ink);border-color:var(--acc)}
.toc .home{border:0;padding-left:0;margin-bottom:12px;color:var(--ink)}
details.toc2{display:none}
main{font-size:16.5px;line-height:1.8}
main h1{font:900 clamp(30px,4vw,46px)/1.2 "Noto Sans SC",sans-serif;letter-spacing:-.01em;margin:0 0 10px}
main h2{font:900 26px/1.35 "Noto Sans SC",sans-serif;margin:64px 0 14px}
main p,main li{max-width:44em}
main p{margin:0 0 14px}
main ul,main ol{margin:0 0 18px;padding-left:1.35em}
main li{margin:5px 0}
main li::marker{color:#64748B}
main b{font-weight:600;color:var(--ice)}
main a{color:var(--acc);text-underline-offset:3px}
.date{color:#7C8BA3;font-size:14.5px}
main code{font:.9em "JetBrains Mono",ui-monospace,Menlo,Consolas,"Noto Sans SC",monospace;background:#0F1A30;padding:2px 6px;border-radius:5px;overflow-wrap:anywhere}
main pre{font:14px/1.75 "JetBrains Mono",ui-monospace,Menlo,Consolas,"Noto Sans SC",monospace;background:var(--band);border:1px solid var(--bd);border-radius:12px;padding:15px 18px;overflow-x:auto;margin:0 0 20px;color:#CBD5E1}
main pre i{font-style:normal;color:var(--acc);font-weight:600}main pre span{color:#7C8BA3}
.lay{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 14px;border-top:1px solid var(--bd);padding-top:26px}
.lay b{font:800 30px/1 "Sofia Sans Condensed","Noto Sans SC",sans-serif;color:var(--acc)}
.lay em{font:400 14.5px/1.4 "Instrument Sans","Noto Sans SC",sans-serif;color:var(--mute)}
.lay .go,.lay .soon{margin-left:auto;font:600 14.5px/1 "Noto Sans SC",sans-serif;border-radius:8px;padding:13px 14px}
.lay .go{background:var(--acc);color:#04120D;text-decoration:none}.lay .soon{color:#7C8BA3;border:1px solid var(--bd)}
.tb{overflow-x:auto;margin:0 0 22px;border:1px solid var(--bd);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.6}
.w table{min-width:760px}
th,td{text-align:left;padding:9px 14px;border-bottom:1px solid var(--bd);vertical-align:top}
tr:last-child td{border-bottom:0}
th{color:var(--mute);font-weight:600;background:var(--band);white-space:nowrap}
td:first-child{color:var(--ice);white-space:nowrap}
.num td,.num th{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.num td:first-child,.num th:first-child{text-align:left;white-space:normal;min-width:9em}
.w td:nth-child(2),.w td:last-child{white-space:nowrap}
@media(max-width:900px){.wrap{grid-template-columns:minmax(0,1fr)}.toc{display:none}details.toc2{display:block;border:1px solid var(--bd);border-radius:12px;margin:0 0 28px;padding:0 6px}details.toc2 summary{padding:13px 10px;cursor:pointer;font-weight:600}details.toc2 .toc{display:block;position:static;max-height:none;padding:0 6px 14px;columns:2}.tb:not(.w) td:first-child{white-space:normal}main{font-size:16px}.lay .go,.lay .soon{margin-left:0}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
'''
page = f'''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>教学方案 从一只杯子到具身 Agent</title>
<meta name="description" content="这套交互课怎么排：三行代码、一个圈、一把尺子；每一层回答什么问题、画面长什么样、先试算出了哪些数。">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;600&family=JetBrains+Mono:wght@400&family=Noto+Sans+SC:wght@400;600;900&family=Sofia+Sans+Condensed:wght@800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/wuliubao/skills@nnviz--v1.1.0/plugins/nnviz/skills/nnviz-teaching-style/assets/nnviz.css">
<style>{CSS}</style>
</head>
<body>
<div class="wrap">
<nav class="toc" aria-label="目录"><a class="home" href="index.html">← 回首页</a>{nav}</nav>
<main>
<h1>{html.escape(title)}</h1>
<details class="toc2"><summary>目录</summary><nav class="toc"><a class="home" href="index.html">← 回首页</a>{nav}</nav></details>
{chr(10).join(body)}
</main>
</div>
</body>
</html>
'''
open(os.path.join(ROOT, 'plan.html'), 'w', encoding='utf-8').write(page); print('plan.html', len(page), '字，', len(toc), '节')
