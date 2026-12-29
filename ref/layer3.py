"""第3层：一帧。五十段示范，一段 150 帧，一秒 30 帧。画面存成视频，数存成表；读的时候一个按秒找，一个按行找。
怎么找、怎么补，和 LeRobot（28f77e9）一样：datasets/dataset_reader.py、datasets/utils.py、datasets/dataset_writer.py。"""
import math
from common import rng, gauss
from layer1 import D, PX, R0, Z0, L, A, LIM
from layer2 import grip, smooth
import layer5

FPS, N, EPS = 30, 150, 50                              # 一秒几帧、一段几帧、一共几段
SPOTS = [(23.0, 10.5), (27.0, -4.0), (24.0, -9.5), (26.0, 1.0), (26.5, 6.5)]        # 杯子轮着摆的五个地方（往前、往左，厘米）
HOME = [0.0, -62.0, 72.0, 62.0, 90.0, 20.0]            # 每段都从收着的样子开始
OPEN, SQUEEZE, HELD = 70.0, 8.0, 38.0                  # 夹爪：人张到 70，捏到 8；杯子这么粗，从臂到 38 就顶住了
T = (4, 50, 80, 84, 94, 98, 128)                       # 第几帧：动身，到跟前，对准，开始捏，捏到底，开始抬，抬到头
WAY = ((-6.5, 7.0, -55.0), (0.0, 4.6, -65.0), (-2.0, 14.0, -50.0))      # 离杯子多远、多高、夹爪朝哪：到跟前，对准，抬起来
ALPHA = 0.3                                            # 从臂一帧追上差的三成
GA, GB = 15.4, 2.1                                     # 杯子中心在手腕前面多远、离不动的那片夹爪偏多少


# ---------- 倒着算：想让两片夹爪中间到哪儿 → 五个角度（和 armviz.js 的 AV.ik 带 grip 一样） ----------
def ik(x, y, z, pitch, roll=90.0):
    v, b0 = GB * math.sin(roll * D), GB * math.cos(roll * D); L3, a3 = math.hypot(GA, b0), math.atan2(b0, GA) / D; t3 = (a3 + pitch) * D
    dx = x - PX; far = math.hypot(dx, y); R = math.sqrt(max(1e-9, far * far - v * v)); q1 = -(math.atan2(y, dx) - math.asin(max(-1, min(1, v / max(far, 1e-6))))) / D
    wr = R - L3 * math.cos(t3) - R0; wz = z - L3 * math.sin(t3) - Z0; l1, l2 = L[:2]; d = math.hypot(wr, wz); top = l1 + l2 - 1e-6; ok = abs(l1 - l2) <= d <= top
    k = 1 if ok else (top if d > top else abs(l1 - l2) + 1e-6) / d; wr *= k; wz *= k; d *= k
    b = -math.acos(max(-1, min(1, (d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2)))); t1 = math.atan2(wz, wr) - math.atan2(l2 * math.sin(b), l1 + l2 * math.cos(b)); t2 = t1 + b
    q2 = A[0] - t1 / D; q3 = A[1] - t2 / D - q2; q = [q1, q2, q3, -pitch - q2 - q3, roll]
    return q, ok and all(lo - 1e-9 <= w <= hi + 1e-9 for w, (lo, hi) in zip(q, LIM))


def cup(k):                                            # 第 k 段，杯子摆在哪
    r = rng(300 + k); x, y = SPOTS[k % 5]; return x + 0.5 * gauss(r), y + 0.5 * gauss(r)


def ways(k): x, y = cup(k); a = math.atan2(y, x - PX); return [ik(x + d * math.cos(a), y + d * math.sin(a), z, p) for d, z, p in WAY]
def keys(k): return [HOME[:5]] + [q for q, _ in ways(k)]                              # 人的手走过的几个样子：收着，到跟前，对准，抬起来


def leader(t, K):                                      # 人手里那条主臂，第 t 帧的六个数（t 可以是小数）
    u, w, z = smooth((t - T[0]) / (T[1] - T[0])), smooth((t - T[1] + 6) / (T[2] - T[1] + 6)), smooth((t - T[5]) / (T[6] - T[5]))
    q = [a + (b - a) * u + (c - b) * w + (d - c) * z for a, b, c, d in zip(*K)]
    return q + [HOME[5] + (OPEN - HOME[5]) * smooth((t - T[0]) / 30) + (SQUEEZE - OPEN) * smooth((t - T[3]) / (T[4] - T[3]))]


def episode(k, n=N, pace=1.0, dt=1.0):                 # 录一段：每一帧先读从臂在哪，再读人让它去哪。pace 人慢几倍，dt 一圈花了几个 1/30 秒
    r = rng(700 + k); K = keys(k); s = HOME[:]; w = [0.0] * 5; Q, G = [], []; al = 1 - (1 - ALPHA) ** dt
    for t in range(n):
        w = [0.85 * a + 0.12 * gauss(r) for a in w]; g = leader(t * dt / pace, K); g = [a + b for a, b in zip(g, w)] + [g[5]]; Q.append(s[:]); G.append(g)
        s = [a + (b - a) * al for a, b in zip(s, g)]
        if t * dt / pace >= T[3]: s[5] = max(s[5], HELD)                      # 杯子顶着，合不下去了
    return Q, G                                        # 在哪，去哪


def carried(k, Q, at=T[3]):                            # 每一帧杯子在哪：夹住以后跟着夹爪走
    x, y = cup(k); P = []; off = None
    for q in Q:
        if off is None and len(P) >= at and q[5] <= HELD + 0.5: g = grip(q); off = (x - g[0], y - g[1], -g[2])
        P.append((x, y, 0.0) if off is None else tuple(a + b for a, b in zip(grip(q), off)))
    return P


def behind(Q, G, j, most=8):                           # 从臂比主臂慢几帧：把“去哪”往后挪几帧，和“在哪”最像
    e = [sum(abs(G[t - s][j] - Q[t][j]) for t in range(most, len(Q))) for s in range(most)]; return e.index(min(e))
def fastest(k, pace=1.0, dt=1.0):                      # 人的本来动作（不算手抖），录下来按一秒 30 帧放，前四个关节最快一秒几度
    K = keys(k); E = [leader(t * dt / pace, K) for t in range(int(N * pace / dt))]; return max(abs(b[j] - a[j]) * FPS for a, b in zip(E, E[1:]) for j in range(4))
def closing(Q): return next(t for t in range(T[3], len(Q)) if Q[t][5] < 50)                                  # 夹爪合过一半的那一帧


# ---------- 两根指针：表按行找，视频按秒找 ----------
def where(k, i): return k * N, k * N / FPS, k * N + i, k * N / FPS + i / FPS          # 这一段从第几行起、第几秒起；这一帧在第几行、第几秒
def back(sec): j = round(sec * FPS); return divmod(j, N)                              # 视频里这一秒，其实是第几段的第几帧
def window(row, k, n=8):                               # 往后要 n 步：出了这一段的，夹回最后一行，再打个记号
    a, b = k * N, (k + 1) * N; R = [row + j for j in range(n)]; return R, [min(max(j, a), b - 1) for j in R], [not a <= j < b for j in R]
def padded(n=100, m=N): return sum(max(0, i + n - m) for i in range(m)), n * m          # 一段里，一共补了几步；一共要了几步


# ---------- 画面晚几帧：拿第5层那十遍示范，把“看见的”换成 d 帧以前的 ----------
def late(d):
    return [(*ep[t - d][:2], *ep[t][2:]) for ep in (layer5.demo(100 + k) for k in range(10)) for t in range(d, len(ep))]


def roll(E, seed, lag=0, noise=0.02):                  # 放它自己走。lag：干活的时候，看见的也是 lag 帧以前的
    r = rng(seed); u, v = layer5.START + 0.4 * gauss(r), 0.12 * gauss(r); P = [(u, v)]
    for t in range(layer5.TMAX):
        a = layer5.policy(E, *P[max(0, len(P) - 1 - lag)])
        if a[2] > 0.5: break
        u += a[0] + noise * gauss(r); v += a[1] + noise * gauss(r); P.append((u, v))
    return P, abs(P[-1][0]) < layer5.TOL and abs(P[-1][1]) < layer5.TOL and a[2] > 0.5


def tries(d, lag=0, n=200):                            # 放 n 回：成几回，合爪的时候离杯子平均还有几厘米，每回停在哪
    E = late(d); R = [roll(E, 6000 + k, lag) for k in range(n)]; return sum(ok for _, ok in R), -sum(P[-1][0] for P, _ in R) / n, [P[-1] for P, _ in R]


# ---------- 填反了：翻示范里最像的几帧，照着做 ----------
def rows(which): return [(q, g, cup(k)) for k in which for q, g in zip(*episode(k))]


def act(E, s, c, same=False, h=4.0, hc=2.0):           # same：表里“去哪”那一列，抄成了“在哪”
    W = 0.0; a = [0.0] * 6
    for q, g, p in E:
        d = sum((x - y) ** 2 for x, y in zip(q, s)) / (2 * h * h) + ((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2) / (2 * hc * hc)
        if d > 30: continue
        w = math.exp(-d); W += w; v = q if same else g
        for i in range(6): a[i] += w * v[i]
    return [x / W for x in a] if W else s[:]


def drive(E, c, same=False, n=N):                      # 从收着的样子开始，让它自己做 n 帧
    s = HOME[:]; P = [s[:]]; near = False
    for t in range(n):
        g = act(E, s, c, same); s = [a + (b - a) * ALPHA for a, b in zip(s, g)]; p = grip(s)
        near = near or math.hypot(p[0] - c[0], p[1] - c[1]) < 1.2 and s[5] < 60
        if near: s[5] = max(s[5], HELD)
        P.append(s[:])
    return P


# ---------- 多大 ----------
PIX = 640 * 480 * 3                                    # 一张画面几个数
def size(frames, cams=2): return cams * PIX * frames, 12 * 4 * frames                  # 画面几个字节，数几个字节
REAL = (50, 11939, 85.7e6)                             # lerobot/svla_so101_pickplace：几段，几帧，两路画面压成视频几个字节


def dump():
    flat = lambda a: [float(v) for p in a for v in p]; o = [v for k in range(EPS) for v in cup(k)]
    for k in (0, 12, 13, 37): Q, G = episode(k); o += flat(Q) + flat(G) + flat(carried(k, Q)) + [closing(Q), fastest(k)] + [behind(Q, G, j) for j in range(4)]
    for n, dt in ((200, 1.5), (300, 1.0)): Q, G = episode(12, n, 2.0, dt); o += flat(Q) + flat(G) + flat(carried(12, Q, int(2 * T[3] / dt))) + [fastest(12, 2.0, dt)]
    for k, i in ((0, 0), (12, 83), (12, 149), (49, 149)): o += list(where(k, i)) + list(back(i / FPS))
    for row, k in ((1947, 12), (1800, 12), (1949, 12), (7498, 49)): _, b, c = window(row, k); o += b + [int(v) for v in c]
    o += padded(100) + padded(8)
    for d in range(6):
        for lag in sorted({0, d}): s, u, e = tries(d, lag, 60); o += [s, u] + flat(e)
    E = rows(range(2, 50, 5)); return o + flat(drive(E, cup(12))) + flat(drive(E, cup(12), True))


if __name__ == '__main__':
    print('第 12 段第 83 帧：从第 %d 行、%.1f 秒起；第 %d 行，%.3f 秒' % where(12, 83), '；忘了加起点 %.3f 秒，读到第 %d 段第 %d 帧' % (83 / FPS, *back(83 / FPS)))
    print('五十段都够得着：', all(ok for k in range(EPS) for _, ok in ways(k)), '；第 0 段和第 12 段的杯子隔 %.1f 厘米' % math.dist(cup(0), cup(12)))
    Q, G = episode(12); names = ['底座', '肩', '肘', '腕', '转腕', '夹爪']
    for i in (0, 30, 65, 83, 90, 100, 149): print('第 %3d 帧 在哪' % i, [round(v, 1) for v in Q[i]], '去哪', [round(v, 1) for v in G[i]])
    for j in range(6): d = [abs(g[j] - q[j]) for q, g in zip(Q, G)]; print(names[j], '最多差 %.1f（第 %d 帧），平均 %.1f' % (max(d), d.index(max(d)), sum(d) / N), '' if j > 3 else '，慢 %d 帧' % behind(Q, G, j))
    print('夹爪合过一半：第 %d 帧；杯子最后在' % closing(Q), [round(v, 1) for v in carried(12, Q)[-1]])
    R, C, M = window(1947, 12); print('从 1947 取 8 步', R, '夹回来', C, '记号', [int(m) for m in M]); _, G3 = episode(13)
    print('这一段最后要去', [round(v) for v in G[149]], '下一段头一帧要去', [round(v) for v in G3[0]], '差', [round(abs(a - b)) for a, b in zip(G[149], G3[0])])
    x, y = padded(); print('一次要 100 步：一段 150 帧里 99 帧要补，补的占 %d / %d = %.0f%%' % (x, y, 100 * x / y))
    p, n = size(1800); print('一帧两路画面 %d 个数；一分钟：画面 %.2f GB，数 %.1f KB，差 %d 倍' % (2 * PIX, p / 1e9, n / 1e3, p // n)); p, n = size(REAL[1]); print('那份公开的：%d 帧不压缩 %.1f GB，压成视频 85.7 MB，小了 %.0f 倍；数不到 %.1f MB' % (REAL[1], p / 1e9, p / REAL[2], n / 1e6))
    for d in (0, 1, 2, 3, 5): s, u, _ = tries(d); t = tries(d, d); print('教的时候晚 %d 帧：200 回成 %d，合爪的时候离杯子 %.2f 厘米；干活也晚这么多：成 %d，%.2f 厘米' % (d, s, u, t[0], t[1]))
    print('掉帧：10 秒录到 200 帧，按 30 帧放 %.2f 秒；人最快一秒 %.0f 度，录下来成了 %.0f 度' % (200 / FPS, fastest(12, 2.0, 1.0), fastest(12, 2.0, 1.5)))
    E = rows(range(2, 50, 5)); c = cup(12); a, b = drive(E, c), drive(E, c, True)
    print('照对的表：最后', [round(v, 1) for v in a[-1]], '；填反了：最后', [round(v, 1) for v in b[-1]], '，5 秒挪了 %.1f 毫米' % (10 * math.dist(grip(b[-1]), grip(b[0]))))
