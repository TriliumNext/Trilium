package org.triliumnotes.trilium;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URL;
import java.net.UnknownHostException;
import java.util.function.BooleanSupplier;

/**
 * Tells whether Android 17 blocks the connection to a server on the local network. An app without
 * {@code ACCESS_LOCAL_NETWORK} gets no error for a TCP connection, which waits until it times out,
 * but a UDP packet to the same address fails at once with {@code EPERM}. Which addresses are local
 * depends on the networks of the device, so they are tried instead of recognized by their range.
 *
 * <p>Holds no Android classes, so it runs in plain JVM unit tests.
 */
final class LocalNetworkGuard {

    interface Resolver {
        InetAddress[] resolve(String host) throws UnknownHostException;
    }

    interface Sender {
        void send(InetSocketAddress target) throws IOException;
    }

    /** How long a server that was not blocked is not tried again, as a sync makes many requests. */
    private static final long OPEN_FOR_NS = 30_000_000_000L;

    private final BooleanSupplier isRestricted;
    private final Resolver resolver;
    private final Sender sender;
    private String openServer;
    private long openSince;

    /** @param isRestricted whether the app lacks a permission that this version of Android requires. */
    LocalNetworkGuard(BooleanSupplier isRestricted) {
        this(isRestricted, InetAddress::getAllByName, LocalNetworkGuard::sendEmptyPacket);
    }

    LocalNetworkGuard(BooleanSupplier isRestricted, Resolver resolver, Sender sender) {
        this.isRestricted = isRestricted;
        this.resolver = resolver;
        this.sender = sender;
    }

    /** Whether every address of the server is blocked. Uses the network, so not for the main thread. */
    boolean isBlocked(URL url) {
        if (!isRestricted.getAsBoolean()) return false;
        int port = url.getPort() == -1 ? url.getDefaultPort() : url.getPort();
        String server = url.getHost() + ":" + port;
        synchronized (this) {
            if (server.equals(openServer) && System.nanoTime() - openSince < OPEN_FOR_NS) return false;
        }

        try {
            boolean blocked = true;
            for (InetAddress address : resolver.resolve(unbracket(url.getHost()))) {
                blocked &= isBlocked(new InetSocketAddress(address, port));
            }
            if (blocked) return true;
        } catch (UnknownHostException e) {
            // The connection reports the unknown host itself.
            return false;
        }
        synchronized (this) {
            openServer = server;
            openSince = System.nanoTime();
        }
        return false;
    }

    private boolean isBlocked(InetSocketAddress target) {
        try {
            sender.send(target);
            return false;
        } catch (IOException e) {
            return String.valueOf(e.getMessage()).contains("EPERM");
        }
    }

    /** {@code URL.getHost()} keeps the brackets of an IPv6 address. */
    private static String unbracket(String host) {
        return host.startsWith("[") && host.endsWith("]") ? host.substring(1, host.length() - 1) : host;
    }

    private static void sendEmptyPacket(InetSocketAddress target) throws IOException {
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.send(new DatagramPacket(new byte[0], 0, target));
        }
    }
}
