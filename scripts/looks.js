// How everything looks. Change colours at the top.
export const looks = `<style>
#ui .chess { --light: #e9dcc3; --dark: #a97e5b; --page: #262a30; --panel: #31363e; --ink: #eceef1; --soft: #a9b1bb; --mark: #f2c84b;
  position: absolute; inset: 0; pointer-events: auto; display: flex; justify-content: center; align-items: center; gap: 28px; padding: 24px; box-sizing: border-box;
  background: var(--page); color: var(--ink); white-space: normal; text-shadow: none; font-weight: 450; font-size: 16px; line-height: 1.4; user-select: none; }
#ui .board { --s: min(calc((100vh - 48px) / 8), calc((100vw - 380px) / 8)); position: relative; flex: none; width: calc(var(--s) * 8); height: calc(var(--s) * 8); touch-action: none; border-radius: 4px; overflow: hidden; }
#ui .sq { position: absolute; width: var(--s); height: var(--s); background: var(--light); color: var(--dark); font-size: calc(var(--s) * .17); font-weight: 650; }
#ui .sq.dark { background: var(--dark); color: var(--light); }
#ui .sq::before { content: ""; position: absolute; inset: 0; }
#ui .sq.last::before { background: var(--mark); opacity: .45; } #ui .sq.chosen::before { background: var(--mark); opacity: .8; }
#ui .sq.check::before { background: radial-gradient(circle, #e0322bee 25%, #e0322b00 72%); }
#ui .sq.can::after { content: ""; position: absolute; inset: 35%; border-radius: 50%; background: #1b1f2455; }
#ui .sq.can.full::after { inset: 4%; background: none; border: calc(var(--s) * .07) solid #1b1f2455; }
#ui .sq i { position: absolute; font-style: normal; } #ui .sq .row { left: 5%; top: 3%; } #ui .sq .col { right: 6%; bottom: 1%; }
#ui .man { position: absolute; left: 0; top: 0; width: var(--s); height: var(--s); transition: transform .16s ease-out; pointer-events: none; z-index: 1; }
#ui .man.drag { transition: none; z-index: 3; } #ui .board.mine { cursor: pointer; }
#ui .chess svg { display: block; width: 100%; height: 100%; stroke-width: 3.2; stroke-linejoin: round; stroke-linecap: round; }
#ui svg.white { fill: #fdfaf3; stroke: #2a2320; } #ui svg.black { fill: #34302f; stroke: #14100f; }
#ui svg .line, #ui svg .cross { fill: none; } #ui svg.black .line { stroke: #d9d0c6; } #ui svg.white .mark { fill: #2a2320; } #ui svg.black .mark { fill: #d9d0c6; stroke: #d9d0c6; } #ui svg .cross { stroke-width: 5.5; }
#ui .side { width: 290px; flex: none; height: min(calc(100vh - 48px), calc(100vw - 380px)); min-height: 320px; display: flex; flex-direction: column; gap: 14px; }
#ui .status { font-size: 21px; font-weight: 650; line-height: 1.25; } #ui .players, #ui .thought { color: var(--soft); font-size: 14px; } #ui .thought { min-height: 4.2em; }
#ui .thought b { color: var(--ink); font-size: 16px; }
#ui .moves { flex: 1; min-height: 0; overflow-y: auto; background: var(--panel); border-radius: 8px; padding: 10px 14px; display: grid; grid-template-columns: 34px 1fr 1fr; align-content: start; gap: 3px 6px; font-variant-numeric: tabular-nums; scrollbar-color: #59616c transparent; }
#ui .moves i { font-style: normal; color: var(--soft); } #ui .moves .now { color: var(--mark); font-weight: 650; }
#ui .buttons { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
#ui .chess button { background: #464d57; color: var(--ink); box-shadow: none; border-radius: 8px; padding: 10px 12px; font-size: 15px; font-weight: 600; }
#ui .chess button:hover { background: #555d69; } #ui .chess button:disabled { opacity: .4; cursor: default; background: #464d57; }
#ui .chess button.main, #ui .chess button.on { background: var(--mark); color: #2b2410; } #ui .chess button.wide { grid-column: 1 / -1; }
#ui .chess button:focus-visible, #ui .chess select:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
#ui .cover { position: absolute; inset: 0; z-index: 5; background: #14171bb8; display: flex; align-items: center; justify-content: center; }
#ui .cover.off { display: none; }
#ui .box { width: 380px; background: var(--panel); border-radius: 12px; padding: 26px; display: flex; flex-direction: column; gap: 16px; }
#ui .box h1 { margin: 0; font-size: 26px; font-weight: 700; } #ui .box label { display: flex; justify-content: space-between; align-items: center; gap: 12px; } #ui .box label.off { display: none; }
#ui .box select { flex: 0 0 210px; font: inherit; padding: 8px 10px; border-radius: 8px; border: 1px solid #59616c; background: #262a30; color: var(--ink); }
#ui .who { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
#ui .promo { display: flex; gap: 8px; background: var(--panel); border-radius: 12px; padding: 14px; } #ui .chess .promo button { width: 84px; height: 84px; padding: 6px; background: #8b939e; }
</style>`;
