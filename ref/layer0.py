"""第0层：一个圈。看一眼杯子，想想还差多少，走几成，再看一眼。
长度用厘米。一圈就是看、想、做各一次。"""
import math
from common import rng, gauss

TOL = 2.0                 # 偏出 2 厘米就夹不住（夹爪张开 10.5 厘米，杯子那么高的地方粗 5.9 厘米，一边留 2.3，再扣一点余量）
START = (16.0, 10.0)      # 夹爪从哪儿出发
CUP = (24.0, -6.0)        # 录那一遍的时候，杯子在哪儿
PX, R0, R1 = 3.8835, 13.5, 32.0     # 底座转轴在哪；夹爪朝下 65 度、离桌面 12 厘米时，够得着离转轴多近、多远


def reach(g):             # 手臂就这么长：够不着的地方，停在够得着的边上
    dx = g[0] - PX; R = math.hypot(dx, g[1]); k = min(max(R, R0), R1) / max(R, 1e-9)
    return [PX + dx * k, g[1] * k]


def loop(T, k, sigma=0.0, late=0, seed=1, start=START, cup=CUP, bump=None, belt=0.0, every=1):
    """一圈一圈走。看的是画面里杯子离夹爪还差多少，所以晚看到的时候，杯子和夹爪都是旧的。
    k 走几成；sigma 看得有多晃；late 晚几圈才看到；bump=(第几圈, dx, dy) 有人推一下杯子；
    belt 传送带每圈把杯子往左送多少；every 隔几圈才看一眼，中间记着自己走了多少，照上一眼的打算走"""
    r = rng(seed); g = list(start); c = list(cup); C = [tuple(c)]; G = [tuple(g)]; S = []; left = None
    for t in range(T):
        if t % every == 0:
            q = max(0, t - late)
            left = [C[q][i] - G[q][i] + (sigma * gauss(r) if sigma else 0.0) for i in (0, 1)]     # 看
        S.append(tuple(left))
        step = [k * v for v in left]                                                             # 想
        g = reach([g[i] + step[i] for i in (0, 1)])                                              # 做
        if every > 1: left = [left[i] - step[i] for i in (0, 1)]
        G.append(tuple(g))
        c[1] += belt
        if bump and t + 1 == bump[0]: c[0] += bump[1]; c[1] += bump[2]
        C.append(tuple(c))
    return G, C, S


def err(g, c): return math.hypot(g[0] - c[0], g[1] - c[1])


def hit(sd):              # 横竖各晃 sd 厘米，落在 2 厘米以内的机会
    return 1 - math.exp(-TOL ** 2 / (2 * sd * sd))


def steady(k): return math.sqrt(k / (2 - k))          # 一直边走边看，最后还晃几成
def kmax(late): return 2 * math.sin(math.pi / (2 * (2 * late + 1)))     # 晚 late 圈看到，走几成就开始越晃越大
def kbest(late): return late ** late / (late + 1) ** (late + 1) if late else 1.0   # 追得最快、又不会冲过头


def grows(k, late):       # 用特征方程核对：z^(d+1) − z^d + k = 0，最大的根有没有超过 1
    import numpy as np
    p = np.zeros(late + 2); p[0] = 1; p[1] -= 1; p[-1] += k
    return max(abs(np.roots(p)))


if __name__ == '__main__':
    print('闭着眼：杯子挪开 5 厘米，偏', 5.0, '厘米，夹住的线是', TOL)
    G, C, _ = loop(12, .3)
    print('睁着眼，每圈走三成，还差：', ' '.join('%.2f' % err(g, c) for g, c in zip(G, C)))
    print('几圈进 2 厘米：', next(t for t, (g, c) in enumerate(zip(G, C)) if err(g, c) < TOL))
    for k in (.1, .3, .6, 1, 1.5, 1.9, 2.1):
        G, C, _ = loop(20, k); e = [err(g, c) for g, c in zip(G, C)]
        print('走 %.1f 成：第 5 圈 %.2f，第 20 圈 %.2f' % (k * 10, e[5], e[20]))
    s = 1.5
    print('看一眼晃 %.1f：看一眼就下手 %.1f%%；边走边看，剩 %.3f 成，晃 %.2f 厘米，%.1f%%' % (s, 100 * hit(s), steady(.3), s * steady(.3), 100 * hit(s * steady(.3))))
    n = 4000; a = b = 0
    for q in range(n):
        r = rng(1000 + q); a += math.hypot(s * gauss(r), s * gauss(r)) < TOL
        G, C, _ = loop(40, .3, s, seed=50000 + q); b += err(G[-1], C[-1]) < TOL
    print('  放 %d 次数出来的：%.1f%%，%.1f%%' % (n, 100 * a / n, 100 * b / n))
    for k in (.1, .3, .5, 1.0): print('  走 %d 成：晃 %.2f 厘米，中 %.1f%%' % (k * 10, s * steady(k), 100 * hit(s * steady(k))))
    print('晚几圈看到 → 走几成就会越晃越大 / 最快又不冲过头')
    for d in (0, 1, 2, 3, 5, 10, 15, 30):
        km, kb = kmax(d), kbest(d); print('  晚 %2d 圈：%.4f（根 %.6f） / %.4f，每圈剩 %.3f，剩三分之一要 %.1f 圈' % (d, km, grows(km, d), kb, d / (d + 1), (math.log(3) / math.log((d + 1) / d)) if d else 1))
    for d, k in ((0, .3), (3, .3), (3, kbest(3)), (10, .3), (10, .14), (10, kbest(10)), (30, .3), (30, kbest(30))):
        G, C, _ = loop(400, k, late=d); e = [err(g, c) for g, c in zip(G, C)]; ok = [i for i in range(401) if max(e[i:]) < TOL]
        print('  晚 %2d 圈走 %.4f：第 10 圈 %.2f 第 20 圈 %.2f 第 40 圈 %.2f；从第几圈起一直在 2 厘米以内：%s' % (d, k, e[10], e[20], e[40], ok[0] if ok else '一直不行'))
    for v in (.3, .6, 1.0): print('传送带每圈 %.1f：走三成，总落后 %.2f；走六成 %.2f' % (v, v / .3, v / .6))
    G, C, _ = loop(60, .3, belt=.6); print('  放出来：', '%.3f' % err(G[-1], C[-1]))
    G, C, _ = loop(40, .3, bump=(12, 3, 8)); e = [err(g, c) for g, c in zip(G, C)]; print('第 12 圈有人推了 %.1f 厘米：' % math.hypot(3, 8), ' '.join('%.1f' % v for v in e[10:26]))
    for ev in (1, 5, 10, 20):
        G, C, _ = loop(40, .3, bump=(12, 3, 8), every=ev); e = [err(g, c) for g, c in zip(G, C)]; print('隔 %d 圈看一眼：推完以后第几圈追回来' % ev, next((t - 12 for t in range(13, 41) if e[t] < TOL), None))
