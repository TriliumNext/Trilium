/**
 * Times the consecutive steps of a sequence, such as a startup. Each step becomes a User Timing
 * measure named `<sequence>: <step>`, which the Timings track of the browser's performance panel
 * shows, and {@link StepTimer.finish} returns the whole sequence as one line for the log.
 */
export class StepTimer {
    private readonly startedAt: number;
    private stepName: string;
    private stepStartedAt: number;
    private readonly durations: [ string, number ][] = [];

    /**
     * @param name names the sequence in the measures.
     * @param firstStep names the step that starts with the timer.
     * @param startedAt is when the first step started, as a `performance.now()` value; `0` is the
     * time origin, which is the navigation start of a page or the creation of a worker.
     */
    constructor(private readonly name: string, firstStep: string, startedAt = performance.now()) {
        this.startedAt = startedAt;
        this.stepName = firstStep;
        this.stepStartedAt = startedAt;
    }

    /** Ends the running step and starts `step`. */
    step(step: string) {
        const now = this.endStep();
        this.stepName = step;
        this.stepStartedAt = now;
    }

    /** Ends the running step and returns the total and each step, as `812 ms (modules 120 ms, …)`. */
    finish() {
        const end = this.endStep();
        const steps = this.durations.map(([ step, ms ]) => `${step} ${Math.round(ms)} ms`).join(", ");
        return `${Math.round(end - this.startedAt)} ms (${steps})`;
    }

    private endStep() {
        const now = performance.now();
        this.durations.push([ this.stepName, now - this.stepStartedAt ]);
        try {
            performance.measure(`${this.name}: ${this.stepName}`, { start: this.stepStartedAt, end: now });
        } catch {
            // Runtimes without the User Timing Level 3 options still get the summary line.
        }
        return now;
    }
}
