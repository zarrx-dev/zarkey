import { describe, expect, it } from "vitest";
import {
  BACKSTOP_MS,
  createUnlockedNotice,
  EXTEND_EVERY_MS,
  type NoticeEffects,
} from "./unlocked-notice-logic";

const FIVE = 5 * 60 * 1000;

function setup() {
  const calls: string[] = [];
  const clock = { now: 1_000_000 };
  const watch = { on: false };
  const effects: NoticeEffects = {
    watchPhone: () => {
      watch.on = true;
    },
    unwatchPhone: () => {
      watch.on = false;
    },
    show: (ms) => calls.push(`show ${ms}`),
    extend: (ms) => calls.push(`extend ${ms}`),
    clear: () => calls.push("clear"),
    scheduleLock: (ms) => calls.push(`schedule ${ms}`),
    cancelLock: () => calls.push("cancel"),
  };
  const notice = createUnlockedNotice(effects, () => clock.now);
  const session = (lockAfterMs = FIVE) => {
    const state = { locked: 0, lockAfterMs };
    return { ...state, state, lock: () => state.locked++ };
  };
  const take = () => calls.splice(0);
  return { notice, session, take, clock, watch };
}

describe("unlocked notice", () => {
  it("shows for the first session and clears after the last one", () => {
    const { notice, session, take } = setup();
    const releaseApp = notice.hold(session());
    const releaseAutofill = notice.hold(session());
    expect(take()).toEqual([
      `show ${FIVE + BACKSTOP_MS}`,
      `show ${FIVE + BACKSTOP_MS}`,
    ]);
    releaseAutofill();
    expect(take()).toEqual([]);
    releaseApp();
    expect(take()).toEqual(["clear", "cancel"]);
    releaseApp();
    expect(take()).toEqual([]);
  });

  it("never shows or schedules when the app locks on leaving", () => {
    const { notice, session, take } = setup();
    notice.hold(session(0));
    notice.touch();
    notice.setAway(true);
    expect(take()).toEqual(["clear", "cancel"]);
  });

  it("schedules on leaving and cancels on return", () => {
    const { notice, session, take } = setup();
    notice.hold(session());
    take();
    notice.setAway(true);
    expect(take()).toEqual([
      `extend ${FIVE + BACKSTOP_MS}`,
      `schedule ${FIVE}`,
    ]);
    notice.setAway(false);
    expect(take()).toEqual(["cancel"]);
  });

  it("schedules nothing with no session, and for one that unlocks while away", () => {
    const { notice, session, take } = setup();
    notice.setAway(true);
    expect(take()).toEqual([]);
    notice.hold(session());
    expect(take()).toEqual([`show ${FIVE + BACKSTOP_MS}`, `schedule ${FIVE}`]);
  });

  it("locks every session on a tap, once", () => {
    const { notice, session, take } = setup();
    const app = session();
    const autofill = session();
    const release = notice.hold(app);
    notice.hold(autofill);
    take();
    notice.lockRequested("tap");
    notice.lockRequested("tap");
    release();
    expect([app.state.locked, autofill.state.locked]).toEqual([1, 1]);
    expect(take()).toEqual(["clear", "cancel", "clear", "cancel"]);
  });

  it("tells each session whether a tap or the alarm locked it", () => {
    const { notice, session } = setup();
    const reasons: string[] = [];
    const held = () => ({
      ...session(),
      lock: (reason: string) => reasons.push(reason),
    });
    notice.hold(held());
    notice.lockRequested("tap");
    notice.hold(held());
    notice.setAway(true);
    notice.lockRequested("time");
    expect(reasons).toEqual(["tap", "time"]);
  });

  it("locks on the alarm while away, not after the return", () => {
    const { notice, session } = setup();
    const app = session();
    notice.hold(app);
    notice.lockRequested("time");
    expect(app.state.locked).toBe(0);
    notice.setAway(true);
    notice.lockRequested("time");
    expect(app.state.locked).toBe(1);
  });

  it("watches the phone only while something is unlocked, whatever the lock time", () => {
    const { notice, session, watch } = setup();
    expect(watch.on).toBe(false);
    const releaseApp = notice.hold(session(0));
    const releaseAutofill = notice.hold(session());
    expect(watch.on).toBe(true);
    releaseAutofill();
    expect(watch.on).toBe(true);
    releaseApp();
    expect(watch.on).toBe(false);
    notice.hold(session());
    notice.lockRequested("tap");
    expect(watch.on).toBe(false);
  });

  it("locks every session when the phone locks, in front or away", () => {
    for (const away of [false, true]) {
      for (const lockAfterMs of [0, FIVE]) {
        const { notice, session, watch } = setup();
        const app = session(lockAfterMs);
        const autofill = session(lockAfterMs);
        notice.hold(app);
        notice.hold(autofill);
        notice.setAway(away);
        notice.lockRequested("phone");
        expect([app.state.locked, autofill.state.locked]).toEqual([1, 1]);
        expect(watch.on).toBe(false);
      }
    }
  });

  it("ignores the phone locking while a form holds it, and does not catch up", () => {
    const { notice, session, take, watch } = setup();
    const app = session();
    const releaseNew = notice.holdPhoneLock();
    const releaseEdit = notice.holdPhoneLock();
    notice.hold(app);
    take();
    releaseNew();
    releaseNew();
    notice.lockRequested("phone");
    expect([app.state.locked, watch.on]).toEqual([0, true]);
    expect(take()).toEqual([]);
    releaseEdit();
    expect(app.state.locked).toBe(0);
    notice.lockRequested("phone");
    expect(app.state.locked).toBe(1);
  });

  it("still locks on a tap or the alarm while a form holds the phone lock", () => {
    const { notice, session } = setup();
    const app = session();
    notice.holdPhoneLock();
    notice.hold(app);
    notice.lockRequested("tap");
    notice.hold(app);
    notice.setAway(true);
    notice.lockRequested("time");
    expect(app.state.locked).toBe(2);
  });

  it("extends on use, not on every touch", () => {
    const { notice, session, take, clock } = setup();
    notice.hold(session());
    take();
    notice.touch();
    expect(take()).toEqual([]);
    clock.now += EXTEND_EVERY_MS;
    notice.touch();
    notice.touch();
    expect(take()).toEqual([`extend ${FIVE + BACKSTOP_MS}`]);
  });
});
