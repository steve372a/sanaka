import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from PIL import Image
from console import Console, serve, text_keys


class TestConsole(unittest.TestCase):
    def test_view_only(self):
        client = Mock()
        for action in ({'op':'key','keys':['enter']}, {'op':'text','text':'hi'},
                       {'op':'win-run','line':'calc'}, {'op':'click','x':0,'y':0}):
            with self.assertRaises(PermissionError):
                Console(client).perform(action)
        self.assertFalse(client.mock_calls)

    def test_batch(self):
        client = Mock()
        client.captureScreen.side_effect = lambda fp, format: Image.new('RGB',(10,8)).save(fp,format)
        vm = Console(client, control=True)
        result = io.StringIO()
        with tempfile.TemporaryDirectory() as folder:
            lines = ['{"op":"shot"}', '{"op":"click","x":9,"y":7}',
                     '{"op":"click","x":10,"y":0}', '{"op":"key","keys":["a"]}']
            self.assertEqual(serve(vm,lines,result,folder),1)
            replies = [json.loads(s) for s in result.getvalue().splitlines()]
            self.assertEqual([r['ok'] for r in replies], [True,True,False])
            self.assertEqual(Path(replies[0]['file']).parent,Path(folder))
            client.mouseMove.assert_called_once_with(9,7)
            client.mousePress.assert_called_once_with(1)
            client.keyPress.assert_not_called()

    @patch('console.time.sleep')
    def test_run(self, sleep):
        client = Mock()
        action = {'op':'win-run','line':r'D:\bin_1.exe'}
        with self.assertRaises(PermissionError):
            Console(client,control=True).perform(action)
        vm = Console(client,control=True,allow_run=True)
        for item in ({'op':'win-run','line':'bad\n'}, {'op':'text','text':'中文'},
                     {'op':'key','keys':['ctrl','bad']}, {'op':'shot','path':'x'}, {'op':'shell'}):
            with self.assertRaises(ValueError):
                vm.perform(item)
        client.keyPress.assert_not_called()
        vm.perform(action)
        self.assertEqual([c.args[0] for c in client.keyPress.call_args_list],
                         ['super-r','ctrl-a','shift-d','shift-;','\\','b','i','n','shift-minus','1','.','e','x','e','enter'])
        self.assertEqual(list(text_keys('+- ')),['shift-=','minus','space'])


if __name__ == '__main__':
    unittest.main()
