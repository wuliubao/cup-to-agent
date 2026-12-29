"""还没做的几层，先把要讲的现象试算一遍，方案里写的数都从这里来。做到哪一层，就把那一层搬成 layerN.py，再逐个核对。
python3 trial.py 2 3 4 …  只算某几层；不写就全算。"""
import math, sys
import numpy as np
from common import rng, gauss
import layer0, layer1, layer5, layer7

GRAB = layer1.ik(24, -6, 4.6, -75)[0]                 # 正要夹杯子的样子
TICK = 4095 / 360                                   # STS3215 一圈 4096 格，LeRobot 里 1 度是 11.375 格


def t2():
    raw = -0.2; deg = raw * 30 + 0; cut = max(-5, min(5, deg)); tick = 2025 + cut * TICK
    print('−0.2 →', deg, '度 → 限到', cut, '度 →', tick, '→', int(tick), '；回读 1960 是 %.2f 度，差 %d 格' % ((1960 - 2025) / TICK, int(tick) - 1960))
    un = lambda v, lo, hi: lo + (v + 1) / 2 * (hi - lo)
    a, b = un(.6, -30, 70), un(.6, 0, 100); p, r = GRAB[:], GRAB[:]; p[2], r[2] = GRAB[2], GRAB[2] + b - a
    print('0.6 用对的表 %.0f 度，用错的表 %.0f 度；肘差这么多，指尖差 %.1f 厘米' % (a, b, math.dist(layer1.fk(p), layer1.fk(r))))
    print('45 度，一步最多 5 度：%d 步，%.2f 秒，一秒最多 %d 度' % (45 / 5, 9 / 30, 5 * 30))
    print('一格 %.3f 度；四个关节各差一格，指尖最多差 %.2f 毫米' % (1 / TICK, 10 * sum(layer1.one_deg(GRAB, i, 1 / TICK) for i in range(4))))
    print('标定的中点差 57 格 = %.1f 度：肩差这么多，指尖差 %.1f 厘米' % (57 / TICK, layer1.one_deg(GRAB, 1, 57 / TICK)))
    print('还原两遍：', -0.2 * 30 * 30, '度；40 弧度当成度：%.0f 度' % math.degrees(40))


def t3():
    print('行号', 1800 + 83, '秒 %.3f，忘了加 60 是 %.3f' % (60 + 83 / 30, 83 / 30), '；最后一行', 1800 + 150 - 1, '，从 1947 取 8 步，越界', 1947 + 8 - 1950, '步')
    print('一帧两路画面 640×480：', 2 * 640 * 480 * 3, '个数；姿态加动作 12 个；一分钟', 60 * 30, '帧，不压缩 %.1f GB' % (2 * 640 * 480 * 3 * 1800 / 2 ** 30))
    print('10 秒只录到 200 帧，按 30 帧放：%.2f 秒，快 %.0f%%' % (200 / 30, 100 * (300 / 200 - 1)))
    D = [layer5.demo(100 + k) for k in range(10)]                             # 画面比动作早 d 帧：看见的是老地方，记的是新动作
    for d in (0, 1, 2, 3, 5):
        E = [(*ep[t - d][:2], *ep[t][2:]) for ep in D for t in range(d, len(ep))]; pol = lambda u, v: layer5.policy(E, u, v); n = 200; ok = 0; ends = []
        for k in range(n):
            P, good = layer5.roll(pol, 6000 + k); ok += good; ends.append(P[-1][0])
        print('画面和动作错 %d 帧：200 回成 %d 回，合爪的时候离杯子 %.1f 厘米' % (d, ok, -sum(ends) / n))


# ---------- 一张小网络，几层共用 ----------
def mlp(X, Y, hid=32, steps=3000, lr=5e-3, seed=0, wd=0.0, loss='mse'):
    g = np.random.default_rng(seed); n = [X.shape[1], hid, hid, Y.shape[1]]; W = [g.normal(0, 1 / math.sqrt(n[i]), (n[i], n[i + 1])) for i in range(3)]; B = [np.zeros(n[i + 1]) for i in range(3)]; P = W + B; M = [np.zeros_like(p) for p in P]; V = [np.zeros_like(p) for p in P]
    def fwd(X, keep=False):
        a = np.tanh(X @ W[0] + B[0]); b = np.tanh(a @ W[1] + B[1]); o = b @ W[2] + B[2]; return (a, b, o) if keep else o
    for t in range(1, steps + 1):
        a, b, o = fwd(X, True); d = (o - Y) / len(X) if loss == 'mse' else (1 / (1 + np.exp(-o)) - Y) / len(X)
        gW2 = b.T @ d; gB2 = d.sum(0); d = d @ W[2].T * (1 - b * b); gW1 = a.T @ d; gB1 = d.sum(0); d = d @ W[1].T * (1 - a * a); G = [X.T @ d, gW1, gW2, d.sum(0), gB1, gB2]
        for i in range(6):
            q = G[i] + (wd * P[i] if i < 3 else 0); M[i] = .9 * M[i] + .1 * q; V[i] = .999 * V[i] + .001 * q * q; P[i] -= lr * (1 - .9 * t / steps) * (M[i] / (1 - .9 ** t)) / (np.sqrt(V[i] / (1 - .999 ** t)) + 1e-8)
    return fwd


def t4():
    lo, hi = np.array([16., -12.]), np.array([32., 12.]); mid = (lo + hi) / 2; g = np.random.default_rng(3); ang = lambda p: layer1.ik(p[0], p[1], 6.0, -75)[0][:4]
    pts = {'50 条全在正中': [mid + g.normal(0, .4, 2) for _ in range(50)],
           '5 个地方各 10 条': [c + g.normal(0, .4, 2) for c in [mid, (19, -8), (19, 8), (29, -8), (29, 8)] for _ in range(10)],
           '10 个地方各 5 条': [c + g.normal(0, .4, 2) for c in [(18, -10), (18, 0), (18, 10), (24, -11), (24, -4), (24, 4), (24, 11), (30, -10), (30, 0), (30, 10)] for _ in range(5)],
           '50 个地方各 1 条': [lo + (hi - lo) * g.random(2) for _ in range(50)]}
    grid = [(x, y) for x in np.arange(16, 32.1, 1) for y in np.arange(-12, 12.1, 1)]; q0 = [20, 0, 0, 0]
    for name, L in pts.items():
        L = np.array([np.asarray(p, float) for p in L]); lab = np.array([ang(p + g.normal(0, .15, 2)) for p in L]); s = (hi - lo) / 2; ms, ss = lab.mean(0), lab.std(0) + 1e-3; r = []
        for sd in range(5):
            f = mlp((L - mid) / s, (lab - ms) / ss, seed=sd); e = [math.dist(layer1.fk([*(f(((np.array(p) - mid) / s)[None])[0] * ss + ms), 0])[:2], p) for p in grid]; tr = [math.dist(layer1.fk([*(f(((p - mid) / s)[None])[0] * ss + ms), 0])[:2], p) for p in L]; r.append((np.mean(np.array(e) < 1), np.mean(tr)))
        print('%s：桌上 %d 个位置，抓得着的占 %.0f%%；在学过的位置上平均差 %.1f 毫米' % (name, len(grid), 100 * np.mean([a for a, _ in r]), 10 * np.mean([b for _, b in r])))
    # 考卷怎么分：同一段里前后两帧几乎一样，按帧打散等于漏题
    r = rng(5); X = []; Y = []; ep = []
    for k in range(20):
        c = (24 + 8 * (r() - .5) * 2, 11 * (r() - .5) * 2); d = [0.6 * gauss(r), 0.6 * gauss(r)]; p = [15.0, 0.0]          # d：这一遍人的习惯，或者相机那天歪了一点
        for t in range(30): a = [.15 * (c[i] + d[i] - p[i]) for i in (0, 1)]; X.append([*p, *c]); Y.append(a); ep.append(k); p = [p[i] + a[i] for i in (0, 1)]
    X, Y, ep = np.array(X), np.array(Y), np.array(ep); knn = lambda tr, te: np.mean([np.linalg.norm(Y[tr][np.argsort(np.linalg.norm(X[tr] - X[i], axis=1))[:2]].mean(0) - Y[i]) for i in te])
    o = np.random.default_rng(1).permutation(600); print('按帧打散分：考卷每步差 %.2f 毫米；按整段分：%.2f 毫米' % (10 * knn(o[120:], o[:120]), 10 * np.mean([knn(np.where(ep % 5 != j)[0], np.where(ep % 5 == j)[0]) for j in range(5)])))


def t6():
    K, TOL = .3, 1.0
    def run(ex, seed, H=30, T=75, sd=.5, push=5.0, ens=None):           # 每次想，信的那个目标都晃一点；想好 H 步，走 ex 步再看
        r = rng(seed); g = 0.0; c = 15.0; at = 25 + int(r() * 20); plans = []; G = [g]; plan = None; back = None
        for t in range(T):
            if t == at: c += push
            if ens is None:
                if plan is None or t - plan[0] >= ex: b = c + sd * gauss(r); plan = (t, [b + (g - b) * (1 - K) ** (j + 1) for j in range(H)])
                g = plan[1][t - plan[0]]
            else:
                b = c + sd * gauss(r); plans.append((t, [b + (g - b) * (1 - K) ** (j + 1) for j in range(H)])); plans = [p for p in plans if t - p[0] < H]; w = [math.exp(-ens * i) for i in range(len(plans))]; g = sum(a * p[1][t - p[0]] for a, p in zip(w, plans)) / sum(w)      # i = 0 是最老的一份
            G.append(g)
            if back is None and t >= at and abs(g - c) < TOL: back = t - at + 1
        jit = sum(abs(G[t + 1] - 2 * G[t] + G[t - 1]) for t in range(12, at - 1)) / (at - 13); return back or T - at, 10 * jit
    for ex in (1, 2, 4, 8, 15, 30): R = [run(ex, 900 + q) for q in range(400)]; print('走 %2d 步再看：被推开 5 厘米，%.1f 步追回来；抖 %.2f 毫米' % (ex, sum(a for a, _ in R) / 400, sum(b for _, b in R) / 400))
    for m, n in ((.01, '老的说话响（LeRobot 的 0.01）'), (0, '一样响'), (-.1, '新的说话响 0.1'), (-.5, '新的说话响 0.5')): R = [run(1, 900 + q, ens=m) for q in range(400)]; print('每步都想、几份合成一份，%s：%.1f 步追回来；抖 %.2f 毫米' % (n, sum(a for a, _ in R) / 400, sum(b for _, b in R) / 400))
    w = [math.exp(-.01 * i) for i in range(30)]; print('30 份一起，最老的占 %.1f%%，最新的占 %.1f%%；10 度和 12 度：%.0f 度' % (100 * w[0] / sum(w), 100 * w[-1] / sum(w), 11))


def t8():
    def data(n, swap, seed):                                             # 红杯子在左（−1）还是右（+1）；嘴里说红（1）还是蓝（−1）；该往哪边去
        g = np.random.default_rng(seed); red = np.where(np.arange(n) < round(swap * n), 1., -1.); say = np.where(g.random(n) < .5, 1., -1.); X = np.c_[red + g.normal(0, .15, n), say]; return X, ((red * say) > 0)[:, None] * 1.0
    for sw in (0, .02, .05, .1, .2, .5):
        A = [];
        for sd in range(20):
            X, Y = data(100, sw, sd); f = mlp(X, Y, hid=8, steps=1500, lr=1e-2, seed=sd, loss='log', wd=1e-4); a, b = data(400, 0, 1000 + sd); c, d = data(400, 1, 2000 + sd); A.append((np.mean((f(a) > 0) == d * 0 + b), np.mean((f(c) > 0) == d)))
        print('100 条里 %2d 条左右对调过：老摆法对 %.0f%%，对调以后对 %.0f%%' % (round(100 * sw), 100 * np.mean([a for a, _ in A]), 100 * np.mean([b for _, b in A])))
    print('LoRA：', 100 * 100, '→', 100 * 4 + 4 * 100, '；6 个关节补到 32 维，六个误差都是 1：', 6 / 32, '；补到 8 维：', 6 / 8)


def wilson(k, n, z=1.959964):
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; h = z / d * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return 100 * (c - h), 100 * (c + h)


def mcnemar(a, b):
    n = a + b; return min(1.0, 2 * sum(math.comb(n, i) for i in range(min(a, b) + 1)) / 2 ** n)


def binom(n, p): return [math.comb(n, k) * p ** k * (1 - p) ** (n - k) for k in range(n + 1)]


def t9():
    for k, n in ((9, 10), (7, 10), (70, 100), (90, 100), (18, 20), (27, 30), (45, 50)): print('%d/%d → %.1f%% 到 %.1f%%' % (k, n, *wilson(k, n)), end='；')
    print()
    for a, b in ((5, 1), (4, 4), (6, 0), (8, 1), (9, 2), (12, 3)): print('只有新的成 %d 对，只有旧的成 %d 对：p = %.3f' % (a, b, mcnemar(a, b)), end='；')
    print()
    P = binom(10, .7); C = np.cumsum(P); best = sum(k * (C[k] ** 5 - (C[k - 1] ** 5 if k else 0)) for k in range(11)); print('五版其实都是七成，各考 10 回，挑最好的：平均 %.1f 回；有一版考到 9 回以上的机会 %.0f%%' % (best, 100 * (1 - C[8] ** 5)))
    q = binom(10, .7); w = binom(10, .9); print('真七成的和真九成的各考 10 回：考出来七成的反而不输的机会 %.0f%%' % (100 * sum(q[i] * w[j] for i in range(11) for j in range(11) if i >= j)))
    for n in (10, 20, 30, 50, 60, 80, 100):
        g = np.random.default_rng(1); a, b = g.binomial(n, .7, 20000), g.binomial(n, .9, 20000); pa = (a + b) / (2 * n); z = (b - a) / n / np.sqrt(np.maximum(pa * (1 - pa), 1e-9) * 2 / n); print('各考 %d 回，看得出七成和九成不一样的机会 %.0f%%' % (n, 100 * np.mean(z > 1.96)), end='；')
    print()
    g = np.random.default_rng(2); T = np.linspace(.8, .5, 40); s = [(np.mean(g.random(20) < T[:20]), np.mean(g.random(20) < T[20:])) for _ in range(20000)]; u = [(np.mean(g.random(20) < T[0::2]), np.mean(g.random(20) < T[1::2])) for _ in range(20000)]
    print('同一版考 40 回，天色从八成暗到五成：先考的 %.0f%%，后考的 %.0f%%；轮流上：%.0f%% 和 %.0f%%' % tuple(100 * v for v in (*np.mean(s, 0), *np.mean(u, 0))))


def t10():
    from math import comb
    f = lambda k: comb(10, k) * comb(6, 8 - k) / comb(16, 8); print('正中 8/10，右边 0/6：碰巧差这么多的机会（Fisher）%.4f' % sum(f(k) for k in range(2, 9) if f(k) <= f(8) + 1e-12))
    print('八节，挨着查平均 %.1f 次，对半劈 %d 次' % (4.5, 3)); D = layer5.base(10)
    for v in (0, .5, 1, 1.5, 2, 3): print('推开 %.1f 厘米：%d / 200' % (v, layer5.score(D, v)), end='；')
    print()


def t11():
    v = 18.0; print('手臂一秒 %d 厘米（第5层的老手，每步 0.6 厘米）' % v); print('画面老了 150 毫秒：%.1f 厘米；500 毫秒：%.1f 厘米' % (.15 * v, .5 * v))
    print('一段 30 步，走到第 8 步人接手，剩 22 步：%.2f 秒，%.1f 厘米' % (22 / 30, 22 * .6)); print('发停 5 毫秒，停稳 400 毫秒：滑出去 %.1f 厘米；发令只占 %.1f%%' % (.005 * v + .4 * v / 2, 100 * 5 / 405))
    print('松劲：从 12 厘米高掉下来 %.2f 秒，落地一秒 %.1f 米' % (math.sqrt(2 * .12 / 9.8), math.sqrt(2 * .12 * 9.8)))


def t12():
    def ok(k, late, sd, q, T=30):
        r = rng(q); c = (20 + 10 * r(), -10 + 20 * r()); s = (16 + 4 * r(), -8 + 16 * r()); G, C, _ = layer0.loop(T, k, sd, late=late, seed=q + 7, start=s, cup=c); return all(layer0.err(G[i], C[i]) < layer0.TOL for i in range(T - 5, T + 1))
    ks = [round(.05 * i, 2) for i in range(1, 27)]; n = 100
    sim = lambda k: sum(ok(k, 0, .3, 100 + q) for q in range(n)); real = lambda k: sum(ok(k, 4, .8, 900 + q) for q in range(n)); r = rng(3); W = [(int(r() * 9), .3 + 1.0 * r()) for _ in range(n)]; dr = lambda k: sum(ok(k, W[q][0], W[q][1], 100 + q) for q in range(n))
    def settle(k, late=0): G, C, _ = layer0.loop(60, k, late=late); e = [layer0.err(a, b) for a, b in zip(G, C)]; i = 60; return next(i for i in range(61) if all(v < layer0.TOL for v in e[i:]))
    print('仿真里（不晚、几乎不晃）：', [(k, sim(k)) for k in (.1, .2, .3, .5, .8, 1.0, 1.2)]); print('真机上（晚 4 圈、晃 0.8 厘米）：', [(k, real(k)) for k in (.1, .2, .3, .5, .8, 1.0, 1.2)]); print('故意捣乱（晚 0 到 8 圈、晃 0.3 到 1.3 厘米随便抽）：', [(k, dr(k)) for k in (.05, .1, .15, .2, .3, .5, .8, 1.0)])
    a = max((k for k in ks if sim(k) == max(map(sim, ks))), key=lambda k: -settle(k)); b = max(ks, key=dr); print('只看仿真，挑 k =', a, '→ 仿真', sim(a), '真机', real(a), '；捣乱以后挑 k =', b, '→ 仿真', dr(b), '真机', real(b))
    print('想一次 100 毫秒，电机 20 毫秒要一个数：10 步 200 毫秒吃完，吃完再想，每 300 毫秒里空等 100；还剩 5 步就开始想，不空等')
    p = (24.0, 5.0, 10.0, 0.0, -75.0, 60.0); print('把“夹爪在哪”的六个数当成六个角度：夹爪跑到', [round(v, 1) for v in layer1.fk(p)], '，差 %.1f 厘米' % math.dist(layer1.fk(p), p[:3]))


def t13():
    pick, again, place = .8, .8, .9; print('抓 0.8、放 0.9，不验收：%.0f%%' % (100 * pick * place))
    for r, n in ((0, '不重试'), (1, '重试 1 次'), (2, '重试 2 次')): print(n, '%.1f%%' % (100 * (1 - (1 - pick) ** (r + 1)) * place), end='；')
    print()
    stuck = .5; g = np.random.default_rng(4)                       # 抓空的里头，一半是杯子被推歪了，再抓也只有两成
    def go(R, look, n=200000):
        ok = np.zeros(n, bool); t = np.zeros(n); c = np.ones(n, bool); bad = np.zeros(n, bool); live = np.ones(n, bool)
        for k in range(R + 1): p = np.where(bad, .2, .8); hit = live & (g.random(n) < p); t[live] += 5; ok |= hit; miss = live & ~hit; bad |= miss & (g.random(n) < stuck); live = miss & (~bad if look else True)
        return 100 * np.mean(ok), np.mean(t), 100 * np.mean(live | (bad & ~ok))
    for R in (0, 1, 2, 3, 5): a = go(R, False); print('一半是推歪的，最多重试 %d 次：抓到 %.0f%%，平均 %.1f 秒' % (R, a[0], a[1]), end='；')
    print()
    for fp in (0, .05, .1, .2): print('验收的把“没抓到”看成“抓到了”的机会 %.0f%%：以为成了、其实是空手的 %.1f%%' % (100 * fp, 100 * .2 * fp / (.8 + .2 * fp)), end='；')
    print('\n大模型想一次 1 到 2 秒，手臂已经转了', 30, '到', 60, '圈')


def b2():
    def servo(kp, kd, ki, T=1.0, dt=.001, tgt=25.0, grav=60.0):         # 角加速度 = 比例 − 阻尼 + 积分 − 重力（度每秒方）
        q = w = s = 0.0; Q = []
        for i in range(int(T / dt)): e = tgt - q; s += e * dt; a = kp * e - kd * w + ki * s - grav; w += a * dt; q += w * dt; Q.append(q)
        return max(Q) - tgt, Q[-1] - tgt, next((i * dt for i in range(len(Q)) if all(abs(v - tgt) < .5 for v in Q[i:])), None)
    for a in ((100, 4, 0), (100, 20, 0), (400, 8, 0), (400, 40, 0), (400, 40, 2000), (1600, 80, 0)): o, e, t = servo(*a); print('比例 %d 阻尼 %d 积分 %d：冲过头 %.1f 度，停下来差 %.2f 度，稳到半度以内 %s' % (*a, max(o, 0), e, '%.2f 秒' % t if t else '一秒内没稳'))


def b3():
    D = np.array(layer7.demos()); m = D.mean(0); U, S, Vt = np.linalg.svd(D - m, full_matrices=False); z = U[:, 0] * S[0] / (S[0] / math.sqrt(len(D))); print('40 条路压成一个数，保住 %.1f%% 的不一样；左边的平均 %.2f，右边的平均 %.2f' % (100 * S[0] ** 2 / (S ** 2).sum(), z[:20].mean(), z[20:].mean()))
    sc = S[0] / math.sqrt(len(D)); s = np.sign(z[0])
    for v in (-1, -.5, 0, .5, 1): print('这个数填 %+.1f：离水壶 %.1f 厘米' % (v, layer7.gap(list(m + s * v * sc * Vt[0]))), end='；')
    print()


def b4():
    H = 100; near = lambda d: max(0, 1 - d / 10); go = sum(near(14 - .6 * t) for t in range(23)); print('越近分越高、抓到加 10 分：23 步抓完 %.1f 分；停在 1 厘米外耗满 %d 步 %.1f 分' % (go + 10, H, go + (H - 23) * near(1))); print('只给“比刚才近了多少”：抓完 %.1f 分，停着不动 %.1f 分' % (14 / 10 + 10, 13 / 10))


T = {'2': t2, '3': t3, '4': t4, '6': t6, '8': t8, '9': t9, '10': t10, '11': t11, '12': t12, '13': t13, 'b2': b2, 'b3': b3, 'b4': b4}
if __name__ == '__main__':
    for k in sys.argv[1:] or T: print('———', k); T[k]()
