"""Run locally with Python 3.10+. No renderer, assets or network needed."""
import copy
import unittest
from verify_motion_contacts import evaluate


class MotionContacts(unittest.TestCase):
    def setUp(self):
        self.profile = {
            'minFrames': 3, 'coverage': {'turn': [-1, 1]},
            'checks': {
                'ring': dict(kind='pin', limit=.25, reduceMean=True),
                'hand': dict(kind='slide', freeTravel=4, limit=1),
                'hem': dict(kind='overlap', minOverlap=2, limit=0),
                'button': dict(kind='depth', axis='turn', sign=1, minTurn=.5, minTravel=2, limit=0)
            }
        }
        after = dict(ring=[[0,0,0,0],[1,0,1,0],[2,0,2,0]],
                     hand=[[0,0,3,4],[0,0,0,0],[0,0,3,3]],
                     hem=[[2],[4],[2]], button=[[-1,-3],[0,0],[1,3]])
        self.track = {'poses': [{'turn': x} for x in (-1, 0, 1)],
                      'after': after, 'before': copy.deepcopy(after)}
        self.track['before']['ring'][1][0] += 2

    def test_valid(self):
        result = evaluate(self.track, self.profile)
        self.assertTrue(result['passed'])
        self.assertEqual(result['checks']['hand']['after']['peak'], 1)

    def test_regressions(self):
        for name, bad in [('ring',[0,0,1,0]),('hand',[0,0,0,6]),
                          ('hem',[-1]),('button',[-1,3]),('button',[-1,0])]:
            with self.subTest(name=name):
                trace = copy.deepcopy(self.track)
                trace['after'][name][0] = bad
                result = evaluate(trace, self.profile)
                self.assertFalse(result['passed'])
                self.assertIn(name+' peak', result['failures'])
                self.assertEqual(result['checks'][name]['after']['worstFrame'], 0)

    def test_no_improvement(self):
        self.track['before'] = self.track['after']
        self.assertIn('ring no improvement', evaluate(self.track, self.profile)['failures'])

    def test_missing_motion(self):
        self.profile['coverage']['turn'] = [-2, 2]
        self.assertFalse(evaluate(self.track, self.profile)['passed'])
        self.track['poses'] = [{'turn': 0}]*3
        with self.assertRaises(ValueError):
            evaluate(self.track, self.profile)

    def test_invalid_evidence(self):
        for name, rows in [('ring', []),('button',[[1,3]]*3),('hem',[[float('nan')]]*3)]:
            trace = copy.deepcopy(self.track)
            trace['after'][name] = rows
            with self.assertRaises(ValueError):
                evaluate(trace, self.profile)


if __name__ == '__main__':
    unittest.main()
