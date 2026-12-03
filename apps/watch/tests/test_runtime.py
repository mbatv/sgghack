"""changedetection.io runs each worker on its own event loop; a loop-bound HTTP client must never be shared."""

import asyncio
import threading

from naughty_or_nice.config import Settings
from naughty_or_nice.runtime import Runtime


def test_each_event_loop_gets_its_own_keenable_client(tmp_path):
    r = Runtime(Settings(keenable_api_key="keen_test", db_path=tmp_path / "x.db"))

    barrier = threading.Barrier(3)

    async def grab():
        a = r.keenable
        await asyncio.to_thread(barrier.wait)  # all three loops alive at once
        return a, r.keenable

    seen = []

    def worker():
        seen.append(asyncio.run(grab()))

    threads = [threading.Thread(target=worker) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    same_loop_pairs = [a is b for a, b in seen]
    assert all(same_loop_pairs)  # one client per loop, reused within it
    assert len({id(a) for a, _ in seen}) == 3  # never shared across loops
