"""Loopback inspector serving only the selected rig and bundled UI."""
import io
import json
import sys
import threading
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import numpy as np
from PIL import Image
from artmesh import Pose, View, compose, layer_image
from inspect_layers import pixel


def serve(args,rig,profile):
    view = View([0,0],rig.size)
    def encode(img):
        buf = io.BytesIO()
        img.save(buf,format='PNG')
        return buf.getvalue()
    @lru_cache(maxsize=12)
    def picture(kind,name,dx,dy,hidden):
        if kind=='master':
            with Image.open(rig.master) as im:
                return encode(im.convert('RGBA'))
        state = {}
        if kind=='shifted':
            state['offset'] = [dx,dy]
            if hidden:
                state['visible'] = False
        elif kind=='solo':
            state['visible'] = True
        pose = Pose(rig,{'layers':{name:state}} if state else {})
        if kind=='solo':
            arr = layer_image(pose,name,view)
        elif kind in ('shifted','normal'):
            arr = compose(pose,view)[0]
        else:
            raise ValueError("Unknown image")
        return encode(Image.fromarray(arr))
    meta = dict(canvasSize=rig.size,hasMaster=bool(rig.master),profile=profile,
                layers=[{k:l.get(k) for k in ('id','label','bbox')} for l in rig.layers.values()])
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            url = urlsplit(self.path)
            params = {k:v[-1] for k,v in parse_qs(url.query).items()}
            mime = 'application/json; charset=utf-8'
            try:
                if url.path in ('/','/inspect-ui.html'):
                    data = Path(__file__).with_name('inspect-ui.html').read_bytes()
                    mime = 'text/html; charset=utf-8'
                elif url.path=='/sweep_browser.js':
                    data = Path(__file__).with_name('sweep_browser.js').read_bytes()
                    mime = 'application/javascript'
                elif url.path=='/api/rig':
                    data = rig.data
                elif url.path=='/api/atlas':
                    index = int(params['i'])
                    if not 0 <= index < len(rig.paths):
                        raise ValueError('Unknown atlas')
                    data = rig.paths[index].read_bytes()
                    mime = 'image/png'
                elif url.path=='/api/meta':
                    data = meta
                elif url.path=='/api/pixel':
                    data = pixel(rig,int(params['x']),int(params['y']))
                elif url.path=='/api/image':
                    data = picture(params['kind'],params.get('layer'),int(params.get('dx',0)),
                                   int(params.get('dy',0)),params.get('hide')=='1')
                    mime = 'image/png'
                else:
                    self.send_error(404)
                    return
                if not isinstance(data,bytes):
                    data = json.dumps(data,ensure_ascii=False).encode()
                self.send_response(200)
                self.send_header('Content-Type',mime)
                self.send_header('Content-Length',str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            except (BrokenPipeError,ConnectionResetError):
                pass
            except (ValueError,KeyError,TypeError) as exc:
                self.send_error(400,explain=str(exc))
        def log_message(self,*args):
            pass
    with ThreadingHTTPServer(('127.0.0.1',args.port),Handler) as server:
        # Node owns this pipe. EOF also releases the port if its parent is killed.
        def monitor():
            sys.stdin.buffer.read()
            server.shutdown()
        threading.Thread(target=monitor,daemon=True).start()
        print(f'http://127.0.0.1:{server.server_port}',flush=True)
        server.serve_forever(poll_interval=0.1)
