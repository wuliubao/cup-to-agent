"""给 parity.js 用：把同样的数用 ref/ 算一遍，按同样的顺序打印出来"""
import json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ref'))
n = int(sys.argv[1]); o = []
flat = lambda a: [float(v) for p in a for v in p]
if n == 0:
    from layer0 import *
    from common import rng, gauss
    def run(T, k, **q):
        G, C, S = loop(T, k, **q); o.extend(flat(G) + flat(C) + flat(S))
    for k in (.1, .3, 1, 1.9, 2.1): run(20, k)
    for d in (3, 10, 30): run(120, .3, late=d)
    run(60, kbest(10), late=10); run(26, .3, bump=(12, 3, 8)); run(42, .3, belt=.6, cup=(27, -16), start=(24, 4))
    for e in (5, 10): run(34, .3, every=e, bump=(12, 3, 8))
    run(40, .3, sigma=1.5, seed=50003)
    for q in range(200):
        r = rng(1000 + q); o += [1.5 * gauss(r), 1.5 * gauss(r)]
        G, C, _ = loop(40, .3, 1.5, seed=50000 + q); o += [G[40][0] - C[40][0], G[40][1] - C[40][1]]
    for d in range(31):
        G, C, _ = loop(400, kbest(d) if d else .3, late=d); e = [err(g, c) for g, c in zip(G, C)]; i = 400
        while i > 0 and e[i - 1] < TOL: i -= 1
        o += [kmax(d), kbest(d), i]
    for s in (.5, 1, 1.5, 3): o.append(hit(s))
    for k in (.1, .3, .6, 1.5): o.append(steady(k))
else:
    m = __import__('layer%d' % n); o = m.dump()
print(json.dumps(o))
