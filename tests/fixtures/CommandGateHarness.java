import dev.androidmcp.helper.CommandGate;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

public final class CommandGateHarness {
    public static void main(String[] args) throws Exception {
        CommandGate gate = new CommandGate(1);
        CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
        AtomicReference<Throwable> outcome = new AtomicReference<>();
        Thread caller = new Thread(() -> {
            try { gate.call(() -> {
                entered.countDown();
                while(release.getCount() != 0) { try { release.await(); } catch(InterruptedException ignored) {} }
                return "late";
            }, 150); outcome.set(new AssertionError("Expected timeout")); }
            catch(Exception expected) { if(!expected.getMessage().contains("unknown"))outcome.set(expected); }
        });
        try {
            caller.start();
            if(!entered.await(2,TimeUnit.SECONDS))throw new AssertionError("Worker never started");
            try { gate.call(() -> "must not run",100);throw new AssertionError("Overload accepted"); }
            catch(RejectedExecutionException expected) {}
            caller.join(2000);
            if(caller.isAlive())throw new AssertionError("Caller remained blocked");
            if(outcome.get()!=null)throw new AssertionError(outcome.get());
            if(gate.activeCount()!=1)throw new AssertionError("Stuck worker must remain accounted for");
            release.countDown();
            for(int i=0;i<100 && gate.activeCount()!=0;i++)Thread.sleep(10);
            if(!gate.call(() -> "recovered",1000).equals("recovered"))throw new AssertionError("No recovery");
            System.out.println("SATURATION_TIMEOUT_RECOVERY_OK");
        } finally {release.countDown();gate.close();}
    }
}
