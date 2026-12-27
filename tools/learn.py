# Step 2 of learning: teaches the network in scripts/judge.js from the games that selfplay.mjs wrote down, and writes scripts/knowledge.js.
#   python tools/learn.py C:/learning/round1 C:/learning/round2        (more games are better: 10 million positions is a start)
# Needs Python with PyTorch (pytorch.org) and is only quick with an NVIDIA graphics card. Afterwards: a match against the old version!
import argparse, base64, glob, math, os, time
import numpy as np, torch
import torch.nn.functional as F

p = argparse.ArgumentParser(); p.add_argument('folders', nargs='+'); p.add_argument('--neurons', type=int, default=384); p.add_argument('--rounds', type=int, default=18)
p.add_argument('--trust', type=float, default=0.95, help="how much the bot's own score counts; the rest is how the game really ended (0.75 played 40 Elo worse)")
p.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '../scripts/knowledge.js'))
o = p.parse_args(); N = o.neurons; dev = 'cuda' if torch.cuda.is_available() else 'cpu'; BATCH = 16384
TOP = 255   # a neuron at full strength, as a whole number

# Read the positions. Those in the middle of a fight are left out (marks): there, looking ahead matters more than judgement.
boards, scores, ends, unseen, size = [], [], [], [], []
for folder in o.folders:
    first = len(scores)
    for file in sorted(glob.glob(os.path.join(folder, '*.bin'))):
        d = np.fromfile(file, dtype=np.uint8); d = d[:len(d) // 36 * 36].reshape(-1, 36); s = d[:, 32:34].copy().view(np.int16)[:, 0].astype(np.float32)
        keep = (d[:, 35] == 0) & (np.abs(s) < 2900); n = keep.sum(); boards.append(d[keep, :32]); scores.append(s[keep]); ends.append(d[keep, 34].astype(np.float32) / 2); size.append(s[keep])
        last = np.zeros(n, bool); last[int(n * .97):] = True; unseen.append(last)   # some games are kept apart, to check that it did not just learn by heart
    # A score means a chance to win: 1 / (1 + e^(-score / K)). Which K fits the results of these games best?
    s, e = torch.tensor(np.concatenate(scores[first:])[::5]), torch.tensor(np.concatenate(ends[first:])[::5])
    K = min(range(80, 600, 3), key=lambda k: F.mse_loss(torch.sigmoid(s / k), e).item()); print(f'{folder}: {sum(map(len, scores[first:])) / 1e6:.2f} million quiet positions, K = {K}')
    for i in range(first, len(scores)): scores[i] = scores[i] / K
boards, scores, ends, unseen, size = (torch.tensor(np.concatenate(x)) for x in (boards, scores, ends, unseen, size))
goal = o.trust * torch.sigmoid(scores) + (1 - o.trust) * ends
X, Y, Xt, Yt, St = boards[~unseen].to(dev), goal[~unseen].to(dev), boards[unseen].to(dev), goal[unseen].to(dev), size[unseen].to(dev)

# The inputs: 12 kinds of pieces (own and others) on 64 squares. Both sides see themselves at the bottom, mirrored so that their king is on the right half.
kinds = torch.full((16,), 12, device=dev); kinds[1:7] = torch.arange(6, device=dev); kinds[9:15] = torch.arange(6, 12, device=dev); squares = torch.arange(64, device=dev)
def look(b):
    piece = torch.stack((b & 15, b >> 4), 2).view(-1, 64).long(); mine, theirs = (piece == 6).int().argmax(1), (piece == 14).int().argmax(1); k = kinds[piece]; sides = []
    for king, kind, turn in ((mine, k, 0), (theirs, torch.where(k < 12, (k + 6) % 12, k), 56)):
        at = (squares ^ turn)[None] ^ torch.where((king & 4) == 0, 7, 0)[:, None]
        sides.append(torch.zeros(len(b), 769, device=dev).scatter_(1, torch.where(kind < 12, kind * 64 + at, 768), 1.0)[:, :768])
    return *sides, ((piece > 0).sum(1) - 2) // 4
class Network(torch.nn.Module):
    def __init__(self):
        super().__init__(); self.rows = torch.nn.Linear(768, N); self.out = torch.nn.Linear(2 * N, 8)
        torch.nn.init.uniform_(self.rows.weight, -0.05, 0.05); torch.nn.init.constant_(self.rows.bias, 0.2); torch.nn.init.zeros_(self.out.bias)
    def forward(self, a, b, part): return self.out(torch.cat((self.rows(a), self.rows(b)), 1).clamp(0, 1).square()).gather(1, part[:, None])[:, 0]
net = Network().to(dev); adam = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-4); steps = o.rounds * (len(X) // BATCH)
speed = torch.optim.lr_scheduler.LambdaLR(adam, lambda i: min(1, i / 200) * (0.5 + 0.5 * math.cos(math.pi * min(1, i / steps))) + 0.003)
error = lambda b, y: ((torch.sigmoid(net(*look(b))) - y) ** 2).mean()

began = time.time()
for r in range(o.rounds):
    order = torch.randperm(len(X), device=dev); total = 0.
    for i in range(0, len(X) - BATCH + 1, BATCH):
        j = order[i:i + BATCH]; adam.zero_grad(); e = error(X[j], Y[j]); e.backward(); adam.step(); speed.step(); total += e.detach()
        with torch.no_grad(): net.rows.weight.clamp_(-127 / TOP, 127 / TOP); net.out.weight.clamp_(-1.98, 1.98)   # they have to fit into 8 bits later
    with torch.no_grad(): t = np.mean([error(Xt[i:i + 65536], Yt[i:i + 65536]).item() for i in range(0, len(Xt), 65536)])
    print(f'round {r + 1} of {o.rounds}: error {1000 * total.item() / (len(X) // BATCH):.3f}, on games it has not seen {1000 * t:.3f}   ({time.time() - began:.0f} s)', flush=True)

# Scores keep the meaning they had in these games (100 is about a pawn).
with torch.no_grad(): small = St.abs() < 500; found = torch.cat([net(*look(b)) for b in Xt[small].split(65536)]); scale = (St[small].abs().sum() / found.abs().sum()).item()
W, B, V, C = (x.detach().cpu().numpy() for x in (net.rows.weight.T, net.rows.bias, net.out.weight, net.out.bias)); fine = np.minimum(1024, 127.4 / np.abs(V).max(1)).astype(int)   # every part of the game has a scale of its own
numbers = base64.b64encode(np.round(W * TOP).astype(np.int8).tobytes() + np.round(B * TOP).astype(np.int16).tobytes() + np.round(V * fine[:, None]).astype(np.int16).tobytes() + np.round(C * TOP * fine).astype(np.int32).tobytes()).decode()
lines = '\n'.join(f"  '{numbers[i:i + 150]}'," for i in range(0, len(numbers), 150))
with open(o.out, 'w', newline='\n') as f: f.write(f"""// What the bot learned from its games against itself: the numbers of the network in judge.js, written as text.
// Made by tools/learn.py. Do not edit by hand.
export const knowledge = {{ neurons: {N}, top: {TOP}, scale: {(scale / (TOP * fine)).tolist()}, numbers: [
{lines}
].join('') }};
""")
print('Written:', os.path.abspath(o.out))
