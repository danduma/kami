"""What Kami is told about itself in a chat, from the real Host program with a scripted model."""

import re
from datetime import datetime, timezone

import pytest

from kamisim.host import REPOSITORY, Host, ScriptedModel, plain_answer

START = datetime(2031, 3, 4, 8, tzinfo=timezone.utc)


@pytest.fixture
def model():
    script = ScriptedModel(plain_answer)
    yield script
    script.close()


@pytest.fixture
def host(model):
    with Host.start(START, model) as host:
        yield host


def words(content):
    return content if isinstance(content, str) else "\n".join(part.get("text", "") for part in content)


def prompt(host, chat):
    """The instructions at the head of the latest request, and everything else in it."""
    first, *rest = host.requests(purpose="chat", chat=chat)[-1]["body"]["input"]
    assert first["role"] in ("system", "developer")
    return words(first["content"]), "\n".join(words(item["content"]) for item in rest if item.get("content"))


def test_kami_knows_in_every_chat_that_it_can_change_itself(host):
    chat = host.new_chat()
    host.say(chat, "Can you modify yourself?")
    told, beside = prompt(host, chat)
    assert "You can change yourself" in told and "{{" not in told
    assert "kami-developer" in told and "kami-developer" in beside  # named, and in the list of skills
    assert (host.data / ".dsh/skills/kami-developer/SKILL.md").is_file()
    # It names no tool, or parameter of one, that Kami does not have, and speaks of nobody else's product.
    offered = host.requests(purpose="chat", chat=chat)[-1]["body"]["tools"]
    tools = {tool["name"] for tool in offered} | {key for tool in offered for key in tool["parameters"].get("properties", {})}
    tools |= set(re.findall(r"^- (\w+): ", told.partition("# More tools")[2], re.MULTILINE))  # Those that it loads when it needs them.
    skills = {path.parent.name for path in (host.data / ".dsh/skills").glob("*/SKILL.md")}
    named = set(re.findall(r"`([^`]+)`", (REPOSITORY / "internal/host/prompts/kami.md").read_text()))
    named = {name for name in named if name.split()[0] != "rtk"}  # A program for the shell, which condenses output.
    assert named and named <= tools | skills, named - tools - skills
    assert not re.search(r"\bmeta\b", told, re.IGNORECASE)


def ask_for(host, name, personality):
    host.call("PATCH", "/v1/board/settings", {"name": name, "personality": personality})


def heads(host, chat):
    """The part that every request begins with, which the provider's cache needs unchanged."""
    return [(r["purpose"], words(r["body"]["input"][0]["content"])) for r in host.requests(chat=chat) if r["purpose"] in ("chat", "compaction")]


def test_the_prompt_stays_the_same_until_the_owner_changes_the_personality(host):
    ask_for(host, "Lu", "Dry, with SEA-SHANTIES.")
    chat = host.new_chat()
    for text in ("Hello", "What is new?", "And now?"):
        host.say(chat, text)
        host.move(hours=5)
    assert len(heads(host, chat)) == 3 and len(set(heads(host, chat))) == 1
    told, beside = prompt(host, chat)
    assert 'Your name is "Lu"' in told and "SEA-SHANTIES" in told and "SEA-SHANTIES" not in beside
    # A summary of a short chat would cost more than it saves.
    ask_for(host, "Bo", "Formal, with TOP-HATS.")
    host.say(chat, "Hello again")
    told, beside = prompt(host, chat)
    assert 'Your name is "Bo"' in told and "TOP-HATS" in told and "SEA-SHANTIES" not in told + beside
    assert "What is new?" in beside and "compaction" not in dict(heads(host, chat))


def test_a_long_chat_goes_on_from_a_summary_with_the_new_personality(host):
    ask_for(host, "Lu", "Dry, with SEA-SHANTIES.")
    chat = host.new_chat()
    host.say(chat, "Keep this in mind. " + "A long story. " * 5000)
    host.say(chat, "Thanks")
    ask_for(host, "Lu", "Formal, with TOP-HATS.")
    host.say(chat, "Who are you now?")
    host.say(chat, "Good")
    asked = heads(host, chat)
    assert [purpose for purpose, _ in asked] == ["chat", "chat", "compaction", "chat", "chat"]
    # The summary still begins like the requests before it, so that it is read from the cache.
    assert asked[0] == asked[1] and asked[2][1] == asked[1][1]
    assert asked[3] == asked[4] and "TOP-HATS" in asked[3][1] and "SEA-SHANTIES" not in asked[3][1]
    told, beside = prompt(host, chat)
    assert "A long story. A long story." not in beside and "compacted-summary" in beside
    assert "Who are you now?" in beside and "Good" in beside
