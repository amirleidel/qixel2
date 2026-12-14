"""Dev server for docs/ on every interface (port 2323), telling browsers to revalidate each file
so phones on the LAN never run stale scripts or icons."""
import functools, http.server, os, sys

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 2323
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
http.server.ThreadingHTTPServer(('', port), functools.partial(Handler, directory=root)).serve_forever()
