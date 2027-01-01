package org.triliumnotes.trilium;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Lets the page ask for the permission that Android 17 requires to connect to the local network.
 * The page calls the inherited {@code requestPermissions} after {@link LocalNetworkGuard} finds
 * that Android blocks a sync the user started.
 */
@CapacitorPlugin(
        name = "LocalNetwork",
        permissions = @Permission(
                alias = "localNetwork",
                strings = {"android.permission.ACCESS_LOCAL_NETWORK"}))
public class LocalNetworkPlugin extends Plugin {

    /** Opens the page of this app in the Android settings, which leads to its permissions. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null)));
        call.resolve();
    }
}
