export const CSS = `
:root{--paper:#f7f4ee;--ink:#1b1b1b;--muted:#666;--rule:#d8d2c6;--accent:#a8430b;--soft:#ece7dc;--good:#2f7d4f}
@media(prefers-color-scheme:dark){:root{--paper:#151515;--ink:#f0ece2;--muted:#a8a296;--rule:#3b3832;--accent:#f0a35e;--soft:#22201d;--good:#7ccf9a}}
*{box-sizing:border-box}
html{background:var(--paper);color:var(--ink)}
body{margin:0;font:17px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:800px;margin:0 auto;padding:44px 22px 70px}
header{border-bottom:3px solid var(--ink);padding-bottom:22px;margin-bottom:30px}
.kicker{font:600 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);margin:0 0 16px}
h1{font-size:clamp(2.2rem,7vw,3.8rem);line-height:1.04;letter-spacing:-.03em;margin:0 0 14px;font-weight:750}
.lede{font-size:1.2rem;max-width:58ch;margin:0 0 14px;color:var(--muted)}
h2{font-size:1.5rem;letter-spacing:-.015em;line-height:1.15;margin:44px 0 14px;padding-top:12px;border-top:1px solid var(--rule)}
h3{font-size:1.08rem;margin:22px 0 8px;font-weight:700}
p,ul{margin:0 0 14px}
ul{padding-left:20px}
li{margin:4px 0}
a{color:var(--accent)}
.button{display:inline-block;margin:4px 0 6px;padding:12px 20px;background:var(--accent);color:var(--paper);font-weight:700;text-decoration:none;border-radius:2px}
.next.none{border-left:3px solid var(--accent);padding:10px 0 10px 12px;margin:14px 0 4px}
.next.none p{margin:0;font-weight:600}
.branch{margin:4px 0 0;color:var(--muted)}
.quiet{color:var(--muted)}
.num{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.car{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;padding:11px 0;border-top:1px solid var(--rule)}
.car:first-child{border-top:0}
.car-num{font-weight:700;white-space:nowrap}
.car-title{flex:1 1 14rem}
.author{color:var(--muted);font-size:.92rem}
.tag{font:600 12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted);border:1px solid var(--rule);padding:2px 6px;border-radius:2px;white-space:nowrap}
.proof{margin:12px 0 0;font-size:.95rem}
.decide-card{border-top:1px solid var(--rule);padding:14px 0}
.decide-card:first-of-type{border-top:0}
.decide-card h3{margin:0 0 6px}
.decide-card p{margin:0 0 10px}
.or,.and{color:var(--muted);font-weight:400}
.action{font-weight:600}
.table-wrap{overflow-x:auto;margin:8px 0 4px}
table.cross{border-collapse:collapse;font-size:.88rem;min-width:16rem}
table.cross th,table.cross td{border:1px solid var(--rule);padding:5px 8px;text-align:left;font-weight:400}
table.cross thead th,table.cross tbody th{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.8rem;color:var(--muted)}
.stack>div{border-top:1px solid var(--rule);padding:11px 0}
.stack>div:first-child{border-top:0}
.stack p{margin:0 0 4px}
.clash-summary{font-weight:600}
.map-grid{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start;margin:12px 0 18px}
.map{display:block;max-width:100%;height:auto;flex:0 0 auto}
.map .edge{stroke:var(--ink);stroke-width:1.6}
.map .edge.soft{stroke:var(--muted);stroke-dasharray:4 3}
.map .edge.clash{stroke:var(--ink)}
.map .edge.repaired{stroke:var(--good);stroke-width:2.2}
.map .edge.hidden{stroke:var(--accent);stroke-width:2.2;stroke-dasharray:2 4}
.map .node{stroke-width:1.6}
.map .node-text{font:600 10px ui-monospace,SFMono-Regular,Menlo,monospace;fill:var(--ink)}
.state-train .node{fill:var(--accent);stroke:var(--accent)}
.state-train .node-text{fill:var(--paper)}
.state-decide .node{fill:var(--soft);stroke:var(--accent);stroke-width:2.4}
.state-left .node{fill:var(--rule);stroke:var(--muted)}
.state-wait .node{fill:var(--paper);stroke:var(--muted);stroke-dasharray:3 2}
.legend{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:6px 18px;font-size:.88rem;color:var(--muted)}
.legend li{display:flex;align-items:center;gap:6px;margin:0}
.legend-dot{width:16px;height:16px;border-radius:50%;border:1.6px solid var(--ink);display:inline-block}
.legend-dot.state-train{background:var(--accent);border-color:var(--accent)}
.legend-dot.state-decide{background:var(--soft);border-color:var(--accent)}
.legend-dot.state-left{background:var(--rule);border-color:var(--muted)}
.legend-dot.state-wait{background:var(--paper);border-color:var(--muted);border-style:dashed}
.legend-line{width:24px;height:0;border-top:2px solid var(--ink);display:inline-block}
.legend-line.edge.soft{border-top:2px dashed var(--muted)}
.legend-line.edge.repaired{border-top:2px solid var(--good)}
.legend-line.edge.hidden{border-top:2px dotted var(--accent)}
details{margin:10px 0}
summary{cursor:pointer;font-weight:600}
details ul{margin-top:8px}
.mistake{border-left:3px solid var(--accent);padding-left:12px;margin:10px 0}
dl.numbers{display:grid;grid-template-columns:8.5rem 1fr;gap:5px 14px;margin:0 0 14px}
dl.numbers dt{color:var(--muted)}
dl.numbers dd{margin:0}
.source{color:var(--muted);font-size:.9rem}
@media(max-width:520px){main{padding:28px 16px 50px}h1{font-size:2rem}.car-title{flex-basis:100%}dl.numbers{grid-template-columns:7.2rem 1fr}}
@media print{body{font-size:11pt}main{max-width:none;padding:0}a{color:inherit;text-decoration:none}.button{color:var(--ink);border:1px solid var(--ink);background:none}h2{break-after:avoid}.decide-card,.map,.car{break-inside:avoid}}
`;
