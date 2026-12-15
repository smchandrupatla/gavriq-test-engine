// KAN-2368: tests that start a child process on a TCP port must not pick the number themselves.
// A fixed port collides with whatever already listens there on the machine running the test:
// tests/testhub-regression.test.ts used 18093, which is the API Desk's host port
// (docker-compose.yml, SBE_API_PORTAL_BASE), so on a machine with that stack up the test's own
// server could not bind and its health poll was answered by the API Desk instead.
import net from "node:net";

/**
 * A TCP port on 127.0.0.1 that the operating system reports as free.
 *
 * The probe socket is closed before the port is returned, so the caller's own process can bind
 * it. Another process could take the port in between; a caller that starts a server on it should
 * still check that the server which answers is its own.
 */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error("the operating system returned no port"));
      });
    });
  });
}
