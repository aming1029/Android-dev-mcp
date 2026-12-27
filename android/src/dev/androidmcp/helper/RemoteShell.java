package dev.androidmcp.helper;

import android.os.Binder;
import android.os.Parcel;
import android.os.RemoteException;

/** Shizuku user service runs outside the app sandbox as shell or root. */
public final class RemoteShell extends Binder {
    public static final String DESCRIPTOR = "dev.androidmcp.helper.RemoteShell";
    public RemoteShell() { attachInterface(null, DESCRIPTOR); }
    @Override protected boolean onTransact(int code, Parcel data, Parcel reply, int flags) throws RemoteException {
        if (code == INTERFACE_TRANSACTION) { reply.writeString(DESCRIPTOR); return true; }
        if (code == 16777115) { System.exit(0); return true; }
        if (code == FIRST_CALL_TRANSACTION) {
            data.enforceInterface(DESCRIPTOR);
            String command = data.readString(); int timeout = data.readInt();
            try { String result = CommandRunner.run(new String[]{"sh", "-c", command}, timeout); reply.writeNoException(); reply.writeString(result); }
            catch (Exception e) { reply.writeException(new IllegalStateException(e.toString())); }
            return true;
        }
        return super.onTransact(code, data, reply, flags);
    }
}
