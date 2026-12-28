"""Scheduled tasks, from the owner's sentence to the result, in the real Host program."""

import json
from datetime import datetime, timedelta, timezone

import pytest

from kamisim.host import Call, Host, ScriptedModel, plain_answer

START = datetime(2031, 3, 5, 8, tzinfo=timezone.utc)  # A Wednesday.
MONDAY = datetime(2031, 3, 10, 9, tzinfo=timezone.utc)
RULE = "DTSTART;TZID=Europe/London:20310305T090000\nRRULE:FREQ=WEEKLY;BYDAY=MO"
NOTE = "memory/topics/work/scheduled/draft-posts.md"


class Script(ScriptedModel):
    def __init__(self):
        self.calls = {}
        super().__init__(self._answer)

    def _answer(self, asked):
        if asked.kind == "chat" and "[SCHEDULE REMINDER" in asked.said:
            return "Here are three posts."
        call = self.calls.get(asked.said) if asked.kind == "chat" else None
        return call if call and not asked.results else plain_answer(asked)


@pytest.fixture
def model():
    script = Script()
    yield script
    script.close()
    assert not script.errors


def tasks(host, **arguments):
    """Has Kami use its tool because the owner said something, and returns what the tool said."""
    said = f"Please do this: {json.dumps(arguments)}"
    host.model.calls[said] = Call("scheduled_tasks", arguments)
    chat = host.new_chat()
    host.say(chat, said)
    asked = [r for r in host.requests(purpose="chat") if r["chat"] == chat][-1]
    output = [i for i in asked["body"]["input"] if i.get("type") == "function_call_output"][-1]["output"]
    return json.loads(output) if isinstance(output, str) and output.startswith(("{", "[")) else output


def posts(host):
    return next((t for t in tasks(host, action="list")["tasks"] if t["note"] == NOTE.removeprefix("memory/")), None)


def rows(host):
    return host.call("GET", "/v1/host/schedules")["tasks"]


def runs(host, session):
    return sum(e["type"] == "user/message" and "[SCHEDULE REMINDER" in json.dumps(e["data"]) for e in host.journal(session))


def test_a_task_from_the_owners_word_to_its_end(model):
    with Host.start(START, model) as host:
        work = next(t for t in host.call("GET", "/v1/topics")["topics"] if t["slug"] == "work")["sessionId"]
        made = tasks(host, action="set", topic="work", title="Draft posts", rrule=RULE,
                     instructions="Draft three posts. Ask before publishing.", ask_first=True)
        assert made["nextRun"] == "2031-03-10T09:00:00+00:00" and "problem" not in made
        assert "x-schedule" in (host.data / NOTE).read_text()

        host.move(MONDAY + timedelta(minutes=1))
        assert runs(host, work) == 1
        last = posts(host)["lastResult"]
        assert (last["outcome"], last["text"], last["sessionId"]) == ("completed", "Here are three posts.", work)

        # Paused by hand in the note, and nobody reads it before the next Monday.
        note = host.data / NOTE
        note.write_text(note.read_text().replace("x-state: active", "x-state: paused"))
        host.move(MONDAY + timedelta(days=7, minutes=1))
        assert runs(host, work) == 1 and posts(host)["state"] == "paused"

        host.halt()
        host.run()
        assert posts(host)["state"] == "paused" and posts(host)["lastResult"] == last
        host.move(MONDAY + timedelta(days=14, minutes=1))
        assert runs(host, work) == 1

        # The Tasks page resumes it, on another day, through the note.
        task, = rows(host)
        assert (task["status"], task["topic"], task["askFirst"]) == ("paused", "work", True)
        patch = {"active": True, "timing": {"kind": "weekly", "weekly": {"time": "10:00:00", "time_zone": "Europe/London", "weekdays": [3]}}}
        host.call("PATCH", f"/v1/host/schedules/{task['record']['id']}", {"id": task["record"]["id"], "action": "update", "patch": patch, "expectedUpdatedAt": task["updatedAt"]})
        assert "BYDAY=WE" in note.read_text() and "x-state: active" in note.read_text()
        host.move(MONDAY + timedelta(days=17))
        assert runs(host, work) == 2

        tasks(host, action="remove", task="draft-posts")
        assert not note.exists() and posts(host) is None and rows(host) == []
        host.move(days=8)
        assert runs(host, work) == 2


def test_a_reminder_comes_once_and_is_done(model):
    with Host.start(START, model) as host:
        tasks(host, action="set", topic="work", title="Call Anna", instructions="Remind me to call Anna.",
              rrule="DTSTART;TZID=Europe/London:20310305T100000\nRRULE:FREQ=DAILY;COUNT=1")
        work = next(t for t in host.call("GET", "/v1/topics")["topics"] if t["slug"] == "work")["sessionId"]
        host.move(days=3)
        assert runs(host, work) == 1
        assert "x-state: done" in (host.data / "memory/topics/work/scheduled/call-anna.md").read_text()
        assert [t["status"] for t in rows(host)] == ["ended"]
        listed = tasks(host, action="list")
        assert listed["tasks"] == [] and listed["done"] == 1


def test_the_background_agent_gets_tasks_that_follow_the_news(model):
    with Host.start(START, model) as host:
        tasks(host, action="set", topic="travel", title="Fares", when="news", instructions="Tell me when fares to Lisbon fall.")
        host.background(True)
        host.move(hours=2)
        asked = host.requests(purpose="background")
        assert asked and "Tell me when fares to Lisbon fall." in json.dumps(asked[-1]["body"])
        # It may look at the tasks. Changing them needs a chat with the owner.
        assert "\n- scheduled_tasks: " in json.dumps(asked[-1]["body"]).replace("\\n", "\n")