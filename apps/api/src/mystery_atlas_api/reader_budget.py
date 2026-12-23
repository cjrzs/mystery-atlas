"""Pack complete citations and preserve the references of selected report notes."""

from dataclasses import asdict

from .assistant_usage import count


def history_window(history, limit):
    result = []
    for turn in reversed(history[-6:]):
        cost = count(turn) + 4
        if cost > limit:
            if not result:
                # Retain the question and a bounded answer for pronoun resolution.
                brief = {"question": turn["question"][:96], "answer": turn["answer"][:120]}
                if count(brief) + 4 <= limit:
                    result.append(brief)
            break
        result.append(turn)
        limit -= cost
    return list(reversed(result))


def _pack_chapters(chapters: list[dict], quota: int) -> list[dict]:
    """Fit chapter-local summaries across the entire 1..ceiling range without dropping later chapters."""
    if not chapters or quota <= 0:
        return []
    full_cost = sum(count(item) + 6 for item in chapters)
    if full_cost <= quota:
        return list(chapters)

    compact = [
        {
            "chapter": item["chapter"],
            "title": item["title"],
            "summary": item.get("summary", ""),
        }
        for item in chapters
    ]
    compact_cost = sum(count(item) + 6 for item in compact)
    if compact_cost <= quota:
        return compact

    # Proportionally trim per-chapter summary length so all chapters fit across the full span.
    budget_per_ch = max(48, (quota // len(chapters)) * 2 - 28)
    trimmed = [
        {
            "chapter": item["chapter"],
            "title": str(item["title"])[:32],
            "summary": str(item.get("summary", ""))[:budget_per_ch],
        }
        for item in chapters
    ]
    if sum(count(item) + 6 for item in trimmed) <= quota:
        return trimmed

    # For extreme chapter counts, binary-search the largest evenly spaced span that fits quota,
    # guaranteeing both chapter 1 and the ceiling chapter are always covered.
    costs = [count(item) + 6 for item in trimmed]

    def sample_indices(k: int) -> list[int]:
        if k >= len(trimmed):
            return list(range(len(trimmed)))
        if k <= 1:
            return [len(trimmed) - 1]
        return sorted({round(i * (len(trimmed) - 1) / (k - 1)) for i in range(k)})

    lo, hi = 1, len(trimmed)
    best = [0, len(trimmed) - 1] if len(trimmed) > 1 else [0]
    while lo <= hi:
        mid = (lo + hi) // 2
        idxs = sample_indices(mid)
        if sum(costs[i] for i in idxs) <= quota:
            best = idxs
            lo = mid + 1
        else:
            hi = mid - 1
    return [trimmed[i] for i in best]


def fit(
    question,
    history,
    ceiling,
    prompt,
    limit,
    ranked,
    replay=None,
    sections=(),
    chapters=None,
):
    query = {"question": question, "history": history_window(history, min(1600, limit // 5))}
    if replay is None:
        query["through_chapter"] = ceiling
        if chapters:
            query["chapters"] = []
        candidates = {i: asdict(p) for i, p in enumerate(ranked, 1)}
        priority = list(candidates)
    else:
        query.update(analysis=[], complete_text=False)
        if sections:
            query["requested_sections"] = sections
        candidates = replay["sources"]
        lookup = {(p["chapter"], p["block"], p["text"]): i for i, p in candidates.items()}
        priority = list(
            dict.fromkeys(
                lookup[k] for p in ranked if (k := (p.chapter, p.block, p.text)) in lookup
            )
        )
    query["sources"] = {}
    remaining = limit - count(query) - count(prompt) - 60
    if remaining < 128:
        query["history"] = []
        remaining = limit - count(query) - count(prompt) - 60
    if replay is None and chapters:
        quota = max(1024, int(remaining * 0.78))
        packed = _pack_chapters(chapters, quota)
        query["chapters"] = packed
        remaining -= sum(count(item) + 6 for item in packed)
    selected = query["sources"]

    def add(i):
        nonlocal remaining
        if i not in candidates or i in selected:
            return
        cost = count(candidates[i]) + 8
        if cost <= remaining:
            selected[i] = candidates[i]
            remaining -= cost

    if replay is not None:
        notes = replay["analysis"]
        quota = max(0, int(remaining * (0.42 if sections else 0.28)))
        for note in notes:
            cost = count(note) + 5
            if cost <= quota:
                query["analysis"].append(dict(note))
                quota -= cost
                remaining -= cost
        for key in priority[:3]:
            add(key)
        for note in query["analysis"]:
            for i in note["refs"]:
                add(i)
    for i in priority:
        add(i)
    # Exact local tokenizer check on final wire representation, including separators.
    while selected and count(prompt) + count(query) + 24 > limit:
        selected.popitem()
    if replay is not None:
        for note in query["analysis"]:
            note["refs"] = [i for i in note["refs"] if i in selected]
        query["complete_text"] = replay["complete_text"] and len(selected) == len(candidates)
    return query
