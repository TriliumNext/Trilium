package org.triliumnotes.trilium;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URL;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;

public class LocalNetworkGuardTest {

    private final List<InetSocketAddress> sent = new ArrayList<>();
    private boolean restricted = true;

    /** A guard whose hosts have {@code addresses}, where Android blocks those that start with 10. */
    private LocalNetworkGuard guard(String... addresses) {
        return new LocalNetworkGuard(() -> restricted, host -> {
            InetAddress[] resolved = new InetAddress[addresses.length];
            for (int i = 0; i < addresses.length; i++) resolved[i] = InetAddress.getByName(addresses[i]);
            if (resolved.length == 0) throw new UnknownHostException(host);
            return resolved;
        }, target -> {
            sent.add(target);
            String address = target.getAddress().getHostAddress();
            if (address.startsWith("10.")) {
                throw new IOException("sendto failed: EPERM (Operation not permitted)");
            }
            if (address.startsWith("203.")) {
                throw new IOException("sendto failed: ENETUNREACH (Network is unreachable)");
            }
        });
    }

    @Test
    public void tellsABlockedAddressFromOneThatFailsForAnotherReason() throws IOException {
        assertTrue(guard("10.0.2.2").isBlocked(new URL("http://nas:8080/api")));
        assertFalse(guard("192.168.0.128").isBlocked(new URL("https://notes.example.com/api")));
        assertFalse(guard("203.0.113.1").isBlocked(new URL("https://notes.example.com/api")));
        assertFalse(guard().isBlocked(new URL("https://missing.example.com/api")));

        // The port is the one of the connection, as Android can exempt single ports.
        assertEquals(8080, sent.get(0).getPort());
        assertEquals(443, sent.get(1).getPort());
    }

    @Test
    public void isBlockedOnlyWhenNoAddressIsLeftToTry() throws IOException {
        assertFalse(guard("10.0.2.2", "192.168.0.128").isBlocked(new URL("http://nas/")));
        assertTrue(guard("10.0.2.2", "10.0.2.3").isBlocked(new URL("http://nas/")));
    }

    @Test
    public void triesAnOpenServerOnceButABlockedOneEachTime() throws IOException {
        LocalNetworkGuard open = guard("192.168.0.128");
        assertFalse(open.isBlocked(new URL("http://nas/a")));
        assertFalse(open.isBlocked(new URL("http://nas/b")));
        assertEquals(1, sent.size());
        assertFalse(open.isBlocked(new URL("http://nas:8080/")));
        assertEquals(2, sent.size());

        LocalNetworkGuard blocked = guard("10.0.2.2");
        assertTrue(blocked.isBlocked(new URL("http://nas/")));
        assertTrue(blocked.isBlocked(new URL("http://nas/")));
        assertEquals(4, sent.size());
    }

    @Test
    public void takesAnIpv6AddressWithoutItsBrackets() throws IOException {
        List<String> hosts = new ArrayList<>();
        new LocalNetworkGuard(() -> true, host -> {
            hosts.add(host);
            return new InetAddress[] { InetAddress.getByName(host) };
        }, target -> {}).isBlocked(new URL("http://[::1]:8080/"));
        assertEquals("::1", hosts.get(0));
    }

    @Test
    public void sendsNothingWhereTheAppIsNotRestricted() throws IOException {
        restricted = false;
        assertFalse(guard("10.0.2.2").isBlocked(new URL("http://nas/")));
        assertTrue(sent.isEmpty());
    }

    @Test
    public void sendsARealPacket() throws IOException {
        assertFalse(new LocalNetworkGuard(() -> true).isBlocked(new URL("http://127.0.0.1:9/")));
    }
}
