package dev.androidmcp.helper;

import java.util.concurrent.*;

public final class CommandGate implements AutoCloseable {
    private final ThreadPoolExecutor executor;
    public CommandGate(int maximum) {
        executor = new ThreadPoolExecutor(maximum,maximum,0L,TimeUnit.MILLISECONDS,new SynchronousQueue<Runnable>(), action -> {
            Thread thread = new Thread(action,"mcp-command"); thread.setDaemon(true); return thread;
        });
    }
    public String call(Callable<String> action, int timeoutMs) throws Exception {
        Future<String> future = executor.submit(action);
        try { return future.get(timeoutMs,TimeUnit.MILLISECONDS); }
        catch(TimeoutException e) { future.cancel(true);throw new IllegalStateException("Command response timed out. Execution result is unknown. Do not retry automatically."); }
        catch(ExecutionException e) { Throwable cause=e.getCause();if(cause instanceof Exception)throw (Exception)cause;throw new IllegalStateException("Command worker failed",cause); }
        catch(InterruptedException e) { future.cancel(true);Thread.currentThread().interrupt();throw e; }
    }
    public int activeCount() { return executor.getActiveCount(); }
    public void close() { executor.shutdownNow(); }
}
