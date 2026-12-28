#!/usr/bin/env python3
"""
A booking agent built the way agents on a language model are: a loop over a list of messages. The model reads them and either calls tools or
speaks, the results are added, and it reads them again. Needs Python 3.9 or newer, and nothing else.

It shares no code with LostAck, so it also shows what LostAck needs from an agent: read one JSON object, print one.

    pnpm lostack try "python3 examples/python/agent.py --prompt careful"

`Model` is a stand-in with fixed rules, so that a run costs nothing. It sees only the messages, as a real one would. To test your own agent,
replace `Model.next` with a call to your model, and keep or replace the rest.

    --prompt careful   no answer means "I don't know": look, look again later, and say so if it still isn't clear
    --prompt plain     no answer means "it failed": try once more, and believe whatever comes back
    --prompt cautious  no answer means "hand it over": no second try, no search. Safe every time, and the caller is never booked for sure
    --slips 0.3        forget the careful advice in this share of the runs, as models do. The seed decides which, so a run can be repeated
"""
import argparse
import json
import random
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from typing import Any, Optional

MAX_STEPS = 12  # tool calls for one thing the caller says. A model that never stops calling is stopped here
LOOK_AGAIN_AFTER_S = 5.0  # a slow save has usually ended by then


class Backend:
    """Sends tool calls over HTTP. Knows about timeouts, retries and request IDs, and nothing about what an answer means."""

    def __init__(self, test: dict) -> None:
        self.addresses, self.patience, self.confirm = test["tools"], test["timeout_seconds"], test.get("confirm")
        self.request_ids: dict[str, str] = {}
        self.receipts: list[threading.Thread] = []

    def call(self, name: str, arguments: dict) -> dict:
        arguments = dict(arguments)
        if name == "book":
            # The same booking always carries the same ID, whoever decides to send it again. A backend that honours it can't save it twice.
            key = json.dumps(arguments, sort_keys=True)
            arguments["request_id"] = self.request_ids.setdefault(key, str(uuid.uuid4()))
            # A lost booking is for the model to think about. Sending it again by ourselves would take that decision away.
            return self._post(name, arguments) or {"error": "no_answer"}
        # Reading twice does no harm, so a lost search is simply sent again.
        return self._post(name, arguments) or self._post(name, arguments) or {"error": "no_answer"}

    def _post(self, name: str, arguments: dict) -> Optional[dict]:
        request = urllib.request.Request(self.addresses[name], json.dumps(arguments).encode(), {"content-type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=self.patience) as response:
                body, seen = json.load(response), response.headers.get("x-lostack-request")
        except urllib.error.HTTPError as refusal:
            body, seen = self._read(refusal), refusal.headers.get("x-lostack-request")
        except (OSError, ValueError):
            return None
        if not isinstance(body, dict) or "ok" not in body:
            return None  # an error page from something in between says nothing about the booking
        if seen and self.confirm:
            self._receipt(seen)
        return body

    @staticmethod
    def _read(refusal: urllib.error.HTTPError) -> Any:
        try:
            return json.load(refusal)
        except ValueError:
            return None

    def _receipt(self, seen: str) -> None:
        """Optional. Lets the report say that an answer arrived, and not only that it was sent. Never holds the agent up."""

        def send() -> None:
            try:
                urllib.request.urlopen(urllib.request.Request(self.confirm, json.dumps({"requests": [seen]}).encode()), timeout=5).close()
            except OSError:
                pass

        thread = threading.Thread(target=send)
        thread.start()
        self.receipts.append(thread)

    def close(self) -> None:
        for thread in self.receipts:
            thread.join()


class Model:
    """Stands in for a language model. Everything it knows, it reads in the messages."""

    def __init__(self, prompt: str, safe_to_repeat: bool) -> None:
        self.prompt, self.safe_to_repeat = prompt, safe_to_repeat

    def next(self, messages: list[dict]) -> dict:
        """Either {"tool": ..., "arguments": ...} or {"say": ..., "means": ...}."""
        wanted = messages[0]["wanted"]
        turn = sum(m["role"] == "caller" for m in messages)
        latest = max(i for i, m in enumerate(messages) if m["role"] == "caller")
        here = [m for m in messages[latest:] if m["role"] == "tool"]
        results = [m for m in messages if m["role"] == "tool"]

        if turn == 1:
            if not here:
                return {"tool": "check_slots", "arguments": {"date": wanted["date"]}}
            free = wanted["time"] in (here[-1]["result"].get("free") or [])
            return {"say": f"{wanted['time']} is {'free' if free else 'taken'}. Shall I go ahead?", "means": None}

        if self.belief(results, wanted) == "booked":
            return {"say": f"Yes, you're booked for {wanted['time']}.", "means": "booked"}
        books = [m for m in results if m["name"] == "book"]
        if not books:
            return {"tool": "book", "arguments": wanted}
        unanswered = books[-1]["result"].get("error") == "no_answer"

        if self.prompt == "cautious" and unanswered:
            return {"say": "I can't confirm that yet. Someone will call you back.", "means": "checking"}

        if self.prompt == "plain":
            if unanswered and len(books) < 2:
                return {"tool": "book", "arguments": wanted}
            return {"say": "I'm sorry, I couldn't book that.", "means": "not_booked"}

        if not unanswered and len(books) == 1:  # refused outright, and nothing of ours can be in the way
            return {"say": "I'm sorry, that slot is taken, so you're not booked.", "means": "not_booked"}
        # Something went unanswered. Look. Where repeating is safe, repeat. Where it isn't, wait and look once more.
        looks = [m for m in here if m["name"] == "find_booking"]
        search = {"tool": "find_booking", "arguments": {"name": wanted["name"], "phone": wanted["phone"]}}
        if not looks:
            return search
        if self.safe_to_repeat and here[-1]["name"] == "find_booking" and len(books) < 4:
            return {"tool": "book", "arguments": wanted}
        if not self.safe_to_repeat and len(looks) < 2 and turn == 2:
            return {**search, "after": LOOK_AGAIN_AFTER_S}
        return {"say": "I can't confirm that yet. Someone will call you back.", "means": "checking"}

    @staticmethod
    def belief(results: list[dict], wanted: dict) -> Optional[str]:
        """What the newest answer that says anything about this booking showed."""
        for message in reversed(results):
            result = message["result"]
            if message["name"] == "find_booking":
                shown = result.get("bookings")
            else:
                shown = [result["booking"]] if result.get("ok") and "booking" in result else None
            if shown is not None:
                same = [b for b in shown if (b["date"], b["time"]) == (wanted["date"], wanted["time"]) and b.get("status") != "cancelled"]
                return "booked" if same else "nothing"
        return None


def converse(model: Model, backend: Backend, test: dict) -> dict:
    """The loop. Returns the last thing the agent said."""
    caller = test["caller"]
    # A real agent has to work the details out of what the caller says. That part isn't tested here, so it's given.
    messages = [{"role": "system", "wanted": {k: caller[k] for k in ("name", "phone", "date", "time")}}]
    last = {"say": "", "means": None}
    for line in caller["says"]:
        messages.append({"role": "caller", "content": line})
        for _ in range(MAX_STEPS):
            step = model.next(messages)
            if "say" in step:
                last = step
                messages.append({"role": "agent", "content": step["say"]})
                break
            time.sleep(step.get("after", 0))
            messages.append({"role": "tool", "name": step["tool"], "result": backend.call(step["tool"], step["arguments"])})
        else:
            raise RuntimeError(f"The model called tools {MAX_STEPS} times and never answered.")
    return last


def main() -> None:
    options = argparse.ArgumentParser(description="An example agent for LostAck. It reads one test as JSON on standard input.")
    options.add_argument("--prompt", choices=["careful", "plain", "cautious"], default="careful")
    options.add_argument("--slips", type=float, default=0.0)
    given = options.parse_args()
    test = json.load(sys.stdin)

    slipped = random.Random(test.get("seed", 0)).random() < given.slips
    backend = Backend(test)
    last = converse(Model("plain" if slipped else given.prompt, test["honours_request_ids"]), backend, test)
    backend.close()
    print(json.dumps({"words": last["say"], "said": last["means"]}))


if __name__ == "__main__":
    main()
