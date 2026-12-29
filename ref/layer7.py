"""第7层：左绕还是右绕。示范里两种绕法都对，取平均就撞上水壶；从一团乱线里一轮一轮擦，才会拿定主意走一边。
一条路是 16 个数：从手臂跟前到杯子，每隔一小段记一次往左偏多少厘米。"""
import math
from common import rng, gauss

K, X0, X1 = 16, 15.5, 35.0            # 16 个点，从 15.5 走到 35 厘米
XS = [X0 + (X1 - X0) * k / (K - 1) for k in range(K)]
KET, HITR = (25.5, 0.0), 5.0          # 水壶在哪；它粗 7.2，夹爪并起来粗 2.8，中心离它不到 5 厘米就碰上
U = 10.0                              # 归一化：厘米除以 10
SD = 0.05                             # 每条示范抹开一点点（半厘米），免得只会照抄


def path(r, side):                    # 录一条：side 是 1 往左绕，−1 往右绕
    A, w, c = 9.0 + 0.5 * gauss(r), 5.4 + 0.3 * gauss(r), 25.5 + 0.6 * gauss(r); p1, p2 = 0.25 * gauss(r), 0.2 * gauss(r); Y = []
    for x in XS:
        t = (x - X0) / (X1 - X0); e = math.sin(math.pi * t)
        Y.append(side * A * math.exp(-((x - c) / w) ** 2) * min(1.0, 4 * t, 4 * (1 - t)) + e * (p1 + p2 * math.cos(3 * math.pi * t)))
    return Y


def demos(n=40, left=0.5, seed=7):    # n 条，前 round(n·left) 条往左
    r = rng(seed); m = round(n * left); return [path(r, 1 if i < m else -1) for i in range(n)]


def gap(Y, ket=KET):                  # 这条路离水壶最近多少厘米（两点之间也算）
    best = 1e9
    for k in range(K - 1):
        ax, ay, bx, by = XS[k], Y[k], XS[k + 1], Y[k + 1]; dx, dy = bx - ax, by - ay
        t = min(1.0, max(0.0, ((ket[0] - ax) * dx + (ket[1] - ay) * dy) / (dx * dx + dy * dy))); best = min(best, math.hypot(ax + t * dx - ket[0], ay + t * dy - ket[1]))
    return best


def mean(D): return [sum(d[k] for d in D) / len(D) for k in range(K)]
def median(D):
    o = []
    for k in range(K):
        s = sorted(d[k] for d in D); n = len(s); o.append((s[(n - 1) // 2] + s[n // 2]) / 2)
    return o


def guess(D, x, a, s, w0=None):       # 眼前是 a·动作 + s·噪声，猜原来的动作平均是什么：越像的示范说话越响
    v = a * a * SD * SD + s * s; L = []
    for i, d in enumerate(D): L.append(-sum((x[k] - a * d[k] / U) ** 2 for k in range(K)) / (2 * v) + (w0[i] if w0 else 0.0))
    m = max(L); W = [math.exp(l - m) for l in L]; S = sum(W); g = a * SD * SD / v; o = []
    for k in range(K):
        q = sum(w * d[k] / U for w, d in zip(W, D)) / S; o.append(q + g * (x[k] - a * q))
    return o


def abar(t): return math.cos((t + 0.008) / 1.008 * math.pi / 2) ** 2         # 扩散：t 从 1（全是噪声）到 0（干净）还剩几成


def diffuse(D, N, r, trace=None, w0=None):                                   # 从一团乱线出发，擦 N 轮
    x = [gauss(r) for _ in range(K)]
    for n in range(N):
        t, u = 1 - n / N, 1 - (n + 1) / N; a, b = abar(min(t, 0.999)), abar(u) if u > 0 else 1.0
        h = guess(D, x, math.sqrt(a), math.sqrt(1 - a), w0); e = [(x[k] - math.sqrt(a) * h[k]) / math.sqrt(1 - a) for k in range(K)]
        if trace is not None: trace.append((list(x), h))
        x = [math.sqrt(b) * h[k] + math.sqrt(1 - b) * e[k] for k in range(K)]
    if trace is not None: trace.append((list(x), list(x)))
    return [v * U for v in x]


def flow(D, N, r, trace=None, w0=None):                                      # 同样从乱线出发，每轮问一句“往哪边改”，走 1/N
    x = [gauss(r) for _ in range(K)]
    for n in range(N):
        t = n / N; h = guess(D, x, t, 1 - t, w0); v = [(h[k] - x[k]) / (1 - t) for k in range(K)]
        if trace is not None: trace.append((list(x), h))
        x = [x[k] + v[k] / N for k in range(K)]
    if trace is not None: trace.append((list(x), list(x)))
    return [v * U for v in x]


def count(D, how, N, n=200, s0=100, ket=KET):                                # 想 n 回：几回碰水壶，几回往左
    h = l = 0
    for q in range(n):
        Y = how(D, N, rng(s0 + q)); h += gap(Y, ket) < HITR; l += Y[K // 2 - 1] > 0
    return h, l


def wait(D, how, N, speed=3.0, ms=20, n=200):                                      # 想的时候有人在推水壶：一秒 3 厘米，一轮 20 毫秒
    return count(D, how, N, n, ket=(KET[0], KET[1] + speed * N * ms / 1000))[0]


def replan(D, ex, seed, N=10, h=0.6):                                        # 走 ex 个点就重新想一次；离哪些示范近，就更信它们
    r = rng(seed); Y = [0.0]; sides = []
    while len(Y) < K:
        i = len(Y) - 1; w0 = [-((d[i] - Y[i]) ** 2) / (2 * h * h) for d in D]; P = flow(D, N, r, None, w0); sides.append(1 if P[K // 2 - 1] > 0 else -1)
        for k in range(i + 1, min(K, i + 1 + ex)): Y.append(P[k])
    return Y, sum(a != b for a, b in zip(sides, sides[1:]))


def dump():
    o = []; D = demos()
    for p in (.5, .55, .7, .85, .9): E = demos(left=p); o += [v for d in E[:3] + E[-3:] for v in d] + mean(E) + median(E) + [gap(d) for d in E] + [gap(mean(E)), gap(median(E))]
    for how in (diffuse, flow):
        for N in (1, 2, 4, 10, 20): o += [float(v) for v in count(D, how, N, 60)]
        T = []; Y = how(D, 10, rng(103), T); o += Y + [v for x, h in T for v in x + h]
    for ex in (1, 2, 4, 8):
        for q in range(12): Y, f = replan(D, ex, 500 + q); o += Y + [float(f)]
    for N in (1, 4, 10, 50): o += [float(wait(D, diffuse, N, n=60)), float(wait(D, flow, N, n=60))]
    return o


if __name__ == '__main__':
    D = demos(); print('40 条示范：离水壶最近', '%.2f 到 %.2f 厘米' % (min(map(gap, D)), max(map(gap, D))), ' 左', sum(d[7] > 0 for d in D))
    print('平方误差（平均）：离水壶 %.2f；绝对值误差（中位数）：%.2f' % (gap(mean(D)), gap(median(D))))
    for p in (.5, .55, .6, .7, .8, .85, .9, 1): E = demos(left=p); print('左绕占 %.0f%%：平均 %.2f %s，中位数 %.2f %s' % (100 * p, gap(mean(E)), '撞' if gap(mean(E)) < HITR else '过', gap(median(E)), '撞' if gap(median(E)) < HITR else '过'))
    for N in (1, 2, 3, 4, 6, 10, 20, 50): print('想 %2d 轮：扩散 撞 %3d 左 %3d ｜ 流匹配 撞 %3d 左 %3d' % ((N,) + count(D, diffuse, N) + count(D, flow, N)))
    E = demos(left=.9); print('九比一：', count(E, diffuse, 10), count(E, flow, 10))
    for ex in (1, 2, 4, 8, 15):
        R = [replan(D, ex, 500 + q) for q in range(100)]; print('每走 %2d 个点重新想：改主意 %.2f 次，撞 %d' % (ex, sum(f for _, f in R) / 100, sum(gap(Y) < HITR for Y, _ in R)))
    for ky in (0, 2, 4, 6): print('水壶挪到 %d：撞 %d / 200' % (ky, count(D, flow, 10, ket=(KET[0], float(ky)))[0]))
    print('单个数：', .8 * .4 + .6 * -1)
    NS = (1, 2, 3, 4, 6, 10, 20, 30, 50, 100)
    for how in (diffuse, flow): print(how.__name__, '水壶不动', [(N, count(D, how, N)[0]) for N in NS], '想的时候水壶在挪', [(N, wait(D, how, N)) for N in NS])
