import unittest
from unittest.mock import patch
import watch

class Gate(unittest.TestCase):
    def setUp(self):
        self.pr = {'number':42,'draft':False,'state':'open','updated_at':'now',
                   'head':{'sha':'new'},'base':{'sha':'base','ref':'main'},
                   'mergeable':True,'mergeable_state':'clean'}
        self.check = {'head_sha':'new','conclusion':'success'}
        self.run = {'pull_requests':[self.pr],'conclusion':'success'}

    def decide(self, verdict='CLEAR', current='base', reviews=None):
        replies = [reviews or [], {'check_runs':[self.check],'total_count':1},
                   {'workflow_runs':[self.run]}, {'sha':current},self.pr]
        with patch.object(watch,'github',side_effect=replies):
            return watch.merge_gate(self.pr,{'decision':verdict})

    def test_only_asks(self):
        self.assertEqual(self.decide(),'Ask')
        self.assertNotEqual(self.decide('CHANGE'),'Ask')
        self.assertNotEqual(self.decide('HOLD'),'Ask')
        self.assertNotEqual(self.decide(current='newer'),'Ask')
        self.assertNotEqual(self.decide(reviews=[{'state':'CHANGES_REQUESTED'}]),'Ask')
        self.pr['draft']=True
        self.assertNotEqual(self.decide(),'Ask')

    def test_ci(self):
        for conclusion in (None,'failure','cancelled','skipped'):
            self.check['conclusion']=conclusion
            self.assertNotEqual(self.decide(),'Ask')
        self.check['conclusion']='success'
        self.run['pull_requests']=[]
        self.assertNotEqual(self.decide(),'Ask')

    def test_no_execution_for_unchanged_or_incomplete_input(self):
        state={'42':{'identity':watch.identity(self.pr),'recheck':False}}
        with patch.object(watch,'assess') as assess:
            watch.inspect(self.pr,state)
            assess.assert_not_called()
        for diff in ['', 'x'*160001,'GIT binary patch']:
            self.assertEqual(watch.assess(self.pr,diff)['decision'],'HOLD')

if __name__ == '__main__':
    unittest.main()
