"""What Kami is told about itself in a chat, from the real Host program with a scripted model."""

from datetime import datetime, timezone

import pytest

from kamisim.host import Host, ScriptedModel, plain_answer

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


def test_the_personality_is_part_of_the_prompt_and_changes_in_an_open_chat(host):
    chat = host.new_chat()
    for name, personality in (("Lu", "Dry, with SEA-SHANTIES."), ("Bo", "Formal, with TOP-HATS.")):
        host.call("PATCH", "/v1/board/settings", {"name": name, "personality": personality})
        host.say(chat, f"Hello {name}")
        told, beside = prompt(host, chat)
        assert f'Your name is "{name}"' in told and personality in told
        assert personality not in beside
    assert "SEA-SHANTIES" not in told + beside
