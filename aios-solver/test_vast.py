"""
Vooraf invullen (2.22.0): what the planner gave an AIOS before the roster was made comes as `vaste_diensten`, not
among the diensten. The solver does not give it again; the rules run on from it, and it counts toward the AIOS's
share.
"""

from __future__ import annotations

import controle
import main
import pytest
from pydantic import ValidationError
from test_hulp import aios, dag, dienst, los_op, markeer, van, weken


def vastzetten(inp: dict, ids: list[str]) -> list[dict]:
    """
    Takes these diensten out of the request and returns them as vaste diensten, the way the app sends them: a block
    wholly filled in keeps its soort and vorm; the rest of a block filled in only in part goes as loose diensten.
    """
    gekozen = [d for d in inp['diensten'] if d['id'] in ids]
    inp['diensten'] = [d for d in inp['diensten'] if d['id'] not in ids]
    blokken = {b['id']: b for b in inp['blokken']}
    vast = []
    for d in gekozen:
        blok = blokken.get(d['blok_id']) if d['blok_id'] else None
        heel = blok is not None and not any(r['blok_id'] == blok['id'] for r in inp['diensten'])
        v = {k: d[k] for k in ('id', 'datum', 'code', 'start_tijd', 'eind_tijd', 'punten')}
        if heel:
            v.update(blok_id=blok['id'], blok_soort=blok['soort'], blok_vorm=blok['vorm'])
        vast.append(v)
    deels = {d['blok_id'] for d in gekozen if d['blok_id']} & {r['blok_id'] for r in inp['diensten']}
    for r in inp['diensten']:
        if r['blok_id'] in deels:
            r['blok_id'] = None
    return vast


def _alleen(inp: dict, a: dict, ids: list[str]) -> None:
    markeer(a, [d['id'] for d in inp['diensten'] if d['id'] not in ids], 'ABSOLUUT', 'ABSENCE')


def test_a_vaste_dienst_is_not_given_again_and_its_day_and_rest_hold():
    """An evening filled in on Thursday: no uitloopdienst that day nor on Friday (its compensation day); Wednesday's may."""

    def uitkomst(vast_ids: list[str]) -> tuple[set[str], main.SolveOutput]:
        inp = weken(1)
        vast = vastzetten(inp, vast_ids)
        x = aios(inp, 'x', vaste_diensten=vast)
        _alleen(inp, x, [dienst('UD', dag(0)), dienst('UD', dag(1)), dienst('UD', dag(2))])
        uit, t = los_op(inp)
        assert not set(vast_ids) & set(t), 'a vaste dienst is not given again'
        return van(t, 'x'), uit

    zonder, _ = uitkomst([])
    assert zonder == {dienst('UD', dag(0)), dienst('UD', dag(1)), dienst('UD', dag(2))}
    met, uit = uitkomst([dienst('AD', dag(1))])
    assert met == {dienst('UD', dag(0))}
    for k in (1, 2):
        assert next(leeg for leeg in uit.leeg if leeg.dienst_id == dienst('UD', dag(k))).redenen == {'VAST': 1}


def test_the_rest_after_a_vaste_night_block_holds():
    """Nights Sunday to Tuesday filled in: Wednesday and Thursday after it are off, as after the quarter before."""
    inp = weken(2)
    nachten = [dienst('ND', dag(k)) for k in (4, 5, 6)]
    vast = vastzetten(inp, nachten)
    assert all(v.get('blok_vorm') == 'ZO_DI' for v in vast)
    x = aios(inp, 'x', vaste_diensten=vast)
    _alleen(inp, x, [dienst('UD', dag(7)), dienst('UD', dag(8)), dienst('UD', dag(9))])
    _, t = los_op(inp)
    assert van(t, 'x') == {dienst('UD', dag(9))}


def test_no_night_follows_a_vaste_night():
    """A night filled in vooraf has its compensation day after it, so no row of nights runs on from it."""
    inp = weken(2)
    inp['blokken'] = []
    for d in inp['diensten']:
        d['blok_id'] = None
    vast = vastzetten(inp, [dienst('ND', dag(6))])
    x = aios(inp, 'x', vaste_diensten=vast)
    _alleen(inp, x, [dienst('ND', dag(5)), dienst('ND', dag(7))])
    uit, t = los_op(inp)
    assert dienst('ND', dag(7)) not in t
    assert next(leeg for leeg in uit.leeg if leeg.dienst_id == dienst('ND', dag(7))).redenen == {'VAST': 1}


def test_one_loose_weekend_dienst_counts_the_vaste_one():
    inp = weken(1)
    vast = vastzetten(inp, [dienst('DD', dag(3))])
    x = aios(inp, 'x', vaste_diensten=vast)
    _alleen(inp, x, [dienst('DD', dag(4))])
    _, t = los_op(inp)
    assert dienst('DD', dag(4)) not in t


def test_what_was_filled_in_counts_toward_the_share():
    """Six alike; one had a night block filled in. The solver gives that one less, the total comes out alike."""
    inp = weken(3)
    nachten = [dienst('ND', dag(k)) for k in (4, 5, 6)]
    vast = vastzetten(inp, nachten)
    for i in range(6):
        aios(inp, f'a{i}', fte=1.0, **({'vaste_diensten': vast} if i == 0 else {}))
    inp['tijdslimiet_seconden'] = 30
    uit, t = los_op(inp)
    per = {p.aios_id: p for p in uit.per_aios}
    punten_solver = {a: sum(d['punten'] for d in inp['diensten'] if t.get(d['id']) == a) for a in per}
    anderen = [punten_solver[f'a{i}'] for i in range(1, 6)]
    assert punten_solver['a0'] < min(anderen)
    assert per['a0'].punten == pytest.approx(punten_solver['a0'] + 3)
    assert per['a0'].nachten >= 3
    assert abs(per['a0'].punten - sum(anderen) / len(anderen)) <= 1.2


def test_the_contract_refuses_a_vaste_dienst_that_is_also_a_dienst_or_outside_the_period():
    inp = weken(1)
    vast = vastzetten(inp, [dienst('UD', dag(0))])
    aios(inp, 'x', vaste_diensten=vast)
    main.SolveInput(**inp)

    ook = weken(1)
    aios(ook, 'x', vaste_diensten=[dict(vast[0])])
    with pytest.raises(ValidationError, match='ook bij de diensten'):
        main.SolveInput(**ook)

    buiten = weken(1)
    vastzetten(buiten, [dienst('UD', dag(0))])
    aios(buiten, 'x', vaste_diensten=[{**vast[0], 'datum': dag(-1).isoformat()}])
    with pytest.raises(ValidationError, match='buiten de periode'):
        main.SolveInput(**buiten)

    dubbel = weken(1)
    vastzetten(dubbel, [dienst('UD', dag(0))])
    aios(dubbel, 'x', vaste_diensten=vast)
    aios(dubbel, 'y', vaste_diensten=vast)
    with pytest.raises(ValidationError, match='twee keer'):
        main.SolveInput(**dubbel)


def test_the_check_judges_the_solvers_diensten_against_the_vaste_ones_only():
    inp = weken(2)
    inp['blokken'] = []
    for d in inp['diensten']:
        d['blok_id'] = None
    vast = vastzetten(inp, [dienst('ND', dag(k)) for k in range(8)] + [dienst('AD', dag(9))])
    aios(inp, 'x', vaste_diensten=vast)
    slots, blok_vorm, mensen, feestdagen = main.naar_model(main.SolveInput(**inp))
    # Eight nights in a row filled in by the planner: the planner's choice, not the solver's fault.
    assert controle.controleer(slots, blok_vorm, mensen, feestdagen, {dienst('UD', dag(12)): 'x'}) == []
    # A dienst of the solver's on the day of a vaste one, or a ninth night after them, is.
    regels = {r for r, _, _ in controle.controleer(slots, blok_vorm, mensen, feestdagen, {dienst('UD', dag(9)): 'x'})}
    assert '3_TWEE_OP_EEN_DAG' in regels
    regels = {r for r, _, _ in controle.controleer(slots, blok_vorm, mensen, feestdagen, {dienst('ND', dag(8)): 'x'})}
    assert '9_MEER_DAN_7_NACHTEN' in regels
