"""Relay a container's ADB clients over host-initiated, loopback-only connections.

The host ADB server stays on localhost. No debug keys, host network, or LAN listener
are needed. Maestro 2.13 routes its device transports through the ADB connection.
"""
import queue
import socket
import threading


def copy(source, target):
    try:
        while True:
            data = source.recv(65536)
            if not data:
                break
            target.sendall(data)
    except OSError:
        pass
    finally:
        try:
            target.shutdown(socket.SHUT_WR)
        except OSError:
            pass


def serve():
    waiting = queue.Queue(maxsize=32)

    def accept_hosts(listener):
        while True:
            connection, _ = listener.accept()
            try:
                waiting.put(connection, timeout=5)
            except queue.Full:
                connection.close()

    def relay(client):
        with client:
            try:
                host = waiting.get(timeout=15)
            except queue.Empty:
                return
            with host:
                try:
                    host.sendall(b"\x01")
                except OSError:
                    return
                thread = threading.Thread(target=copy, args=(client, host), daemon=True)
                thread.start()
                copy(host, client)
                thread.join()

    with socket.create_server(("0.0.0.0", 48037)) as hosts, socket.create_server(
        ("127.0.0.1", 5037)
    ) as clients:
        threading.Thread(target=accept_hosts, args=(hosts,), daemon=True).start()
        while True:
            connection, _ = clients.accept()
            threading.Thread(target=relay, args=(connection,), daemon=True).start()


if __name__ == "__main__":
    serve()
