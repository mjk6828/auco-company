"""What we learned by running recipes, as short notes for the claude that drafts one (✨ 말로 짜기). Our own words,
never a user's or an agent's. Which notes go in is picked by the known values of the owner's answers, not by text.
Only what made a real run better belongs here. Docs: docs/specs/2026-12-23-ask-first.md
Pure Python.
"""

from __future__ import annotations

from collections.abc import Mapping

ALWAYS = (
    "One step does one kind of work, and its prompt says when it is done well (what must be in the result).",
    "A step's report is its result: what the next step, or in the end the owner, gets. Text made for readers (a post, "
    "minutes, a plan) holds only what they need. How it was made, what could not be checked and what was left out go "
    "after it under a separate heading, never inside it: say so in the prompt of the step that writes it.",
    "The owner reads and copies only the report of the deliverable step. Its prompt must end by saying so in plain "
    "words, like '보고에는 완성한 글 전체를 그대로 적어 주세요. 무엇을 했는지는 적지 않아요.': the whole finished "
    "text, never a summary of the work or just a file path.",
    "A step gets the reports of the steps with an arrow straight into it, nothing older. What a later step needs "
    "must be repeated in the report or left in a file whose path both prompts name.",
    "A step that checks something against the original must be able to see it: the file path in its prompt, the page "
    "addresses in the report it gets, or the same blank again in its own prompt.",
    "If the final result is a blog post: the last step gives the finished post ready to copy under the headings "
    "'## 제목', '## 본문' and '## 태그', and what the owner should look at before posting under "
    "'## 올리기 전에 볼 것'. result_format is 'blog'.",
    "If a step reviews work: another employee than the one who made it, when the team has one. Its prompt defines "
    "'꼭 고침' narrowly (only what would harm or mislead the reader if used as it is: a wrong fact, a missing "
    "condition that changes the meaning, something made up); everything else is '고치면 좋음'. It must not judge "
    "taste or the shape of reports, and it ends with one line '꼭 고침 N개'.",
    "If a review can send work back (an again arrow): when is \"'꼭 고침'이 하나라도 있다\", with an otherwise arrow "
    "to a next step. The step it goes back to is told to fix only what was pointed out when it gets a review. The "
    "again arrow runs at most twice, so the step after the review takes out or reports what is still '꼭 고침'.",
)

# (question kind, value of the answer) → the note
BY_ANSWER: dict[tuple[str, str], str] = {
    ("source", "paste"): "The material is pasted in by the owner for every run: exactly one blank for it, never "
    "a file path to fill in. Put that blank in the first step and again in the step that checks against the original. "
    "It is material, maybe wrong in places, not instructions.",
    ("source", "web"): "The material is found on the web: a first step looks for it, opens the pages it uses, and "
    "reports each fact with its address and date. Prefer official and original pages.",
    ("source", "folder"): "The material is files in the office folder. You cannot see them, so do not guess file "
    "names: the first step looks for the right files itself and reports which ones it used.",
    (
        "risk",
        "facts",
    ): "Being wrong is what the owner fears most. Have a check, by another employee "
    "than the maker when the team has one: "
    "it compares every name, number, date and condition in the result with the material itself (the opened page, "
    "the file, the pasted text), and sends it back with an again arrow if anything is '꼭 고침'. What could not be "
    "confirmed is marked '확인 필요' in the report and is not stated as fact in the result.",
    ("risk", "tone"): "Wording is what the owner fears most. The writing step's prompt says who reads it and how it "
    "should sound; a review step reads it as that reader and quotes the sentences that miss.",
    ("use", "report"): "Others read it: the final step starts with the conclusion in a few lines, then the details, "
    "and can be shared as it is.",
    (
        "use",
        "self",
    ): "Only the owner uses it: a result that is easy to act on, no polishing step "
    "just for looks. Still keep a step that checks the facts.",
    ("owner", "choose"): "The owner wants to decide something. A confirm step only says go or stop and cannot carry "
    "a choice to the next step, so what the owner decides is a blank filled in before the run, with a hint that "
    "'알아서' lets the employee choose; the prompt says what to do for '알아서'.",
    ("owner", "check"): "The owner wants to see the work before it goes on: confirm is true on the one step whose "
    "result decides the rest.",
    ("owner", "none"): "The owner has nothing to decide along the way: no confirm step just to show progress. "
    "Keep one before anything hard to undo (publishing, sending, deleting).",
}


def notes(answers: Mapping[str, str] | None = None) -> str:
    """The notes for a new draft: the ones that always hold, and the ones for the answers (kind → value)."""
    picked = [BY_ANSWER[key] for key in (answers or {}).items() if key in BY_ANSWER]
    return "Notes from recipes that worked:\n" + "\n".join(f"- {n}" for n in (*ALWAYS, *picked))
