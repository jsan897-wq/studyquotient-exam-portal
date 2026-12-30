import functools
import http.server
import os
import socket
import socketserver
import threading
import webbrowser


def find_free_port(start=8080):
    for port in range(start, start + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port
    return 0


def main():
    root = os.path.dirname(os.path.abspath(__file__))
    port = find_free_port(8080)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
    with socketserver.ThreadingTCPServer(("127.0.0.1", port), handler) as httpd:
        actual_port = httpd.server_address[1]
        url = f"http://127.0.0.1:{actual_port}/index.html"
        print(f"Serving StudyQuotients Portal at {url}")
        print("Press Ctrl+C to stop.")
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.")


if __name__ == "__main__":
    main()
