#!/usr/bin/env python3
"""Génère dark.css (thème sombre de Plata) à partir de styles.css.

Principe : chaque couleur écrite en dur dans styles.css est convertie en son équivalent sombre
(les fonds clairs deviennent des fonds sombres, les textes foncés deviennent clairs, les
couleurs d'accent saturées sont conservées). Toutes les règles générées sont préfixées par
html[data-theme="dark"], donc elles ne s'appliquent que lorsque le mode sombre est actif.
Les retouches manuelles sont dans tools/dark-tweaks.css (ajoutées à la fin).

Utilisation : python3 tools/build-dark.py   (à relancer après toute modification de styles.css)
"""
import colorsys
import pathlib
import re

import tinycss2
from tinycss2.color3 import parse_color

ROOT = pathlib.Path(__file__).resolve().parent.parent
PREFIX = 'html[data-theme="dark"]'

TEXT_PROPS = {'color', 'fill', 'stroke', 'caret-color', 'text-decoration-color', 'accent-color'}
BG_PROPS = {'background', 'background-color'}
BORDER_PREFIXES = ('border', 'outline')
CUSTOM_BG = {'--panel': 'bg', '--soft': 'bg', '--line': 'border', '--muted': 'text'}


def to_hls(rgba):
    return colorsys.rgb_to_hls(rgba.red, rgba.green, rgba.blue)


def from_hls(h, l, s):
    return colorsys.hls_to_rgb(h, max(0, min(1, l)), max(0, min(1, s)))


def fmt(rgb, alpha):
    r, g, b = (round(c * 255) for c in rgb)
    if alpha >= 0.999:
        return f'#{r:02x}{g:02x}{b:02x}'
    return f'rgba({r},{g},{b},{alpha:.2f}'.rstrip('0').rstrip('.') + ')'


def is_accent(l, s):
    return (l < 0.45 and s > 0.22) or (l < 0.2 and s > 0.1) or (s > 0.75 and 0.3 <= l <= 0.8)


def map_color(rgba, kind):
    """kind : 'bg', 'text', 'border' ou 'shadow'. Renvoie la chaîne CSS de la couleur sombre."""
    h, l, s = to_hls(rgba)
    a = rgba.alpha
    if kind == 'shadow':
        return fmt((0, 0, 0), min(0.6, max(a * 2.2, 0.28)))
    if kind == 'text':
        if l > 0.93 and s < 0.2:          # blanc : texte posé sur un fond d'accent ou sombre, conservé
            return fmt(from_hls(h, l, s), a)
        nl = 0.97 - 0.55 * l
        return fmt(from_hls(h, nl, min(s, 0.55)), a)
    if kind == 'border':
        if is_accent(l, s):
            return fmt(from_hls(h, l, s), a)
        nl = 0.20 + (1 - l) * 0.60 if l >= 0.5 else 0.45 + l * 0.2
        return fmt(from_hls(h, nl, min(s, 0.35)), a)
    # fond
    if a < 0.5 and l > 0.9:               # voile blanc translucide : devient un voile clair très léger
        return fmt((1, 1, 1), a * 0.55)
    if is_accent(l, s):
        return fmt(from_hls(h, l, s), a)
    if l >= 0.5:
        nl = 0.045 + ((l - 0.5) / 0.5) ** 8 * 0.08
        # les teintes (vert, rouge, jaune clairs) gardent leur couleur mais en version assombrie
        ns = min(s, 0.45) * 0.7
        return fmt(from_hls(h, nl + (0.04 if s > 0.3 else 0), ns), a)
    return fmt(from_hls(h, 0.28 + l * 0.2, min(s, 0.3)), a)


COLOR_RE = re.compile(r'#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b')


def prop_kind(name):
    if name in TEXT_PROPS:
        return 'text'
    if name in BG_PROPS:
        return 'bg'
    if name == 'box-shadow' or name == 'text-shadow':
        return 'shadow'
    if name.startswith(BORDER_PREFIXES):
        return 'border'
    if name in CUSTOM_BG:
        return {'bg': 'bg', 'border': 'border', 'text': 'text'}[CUSTOM_BG[name]]
    return None


def convert_value(value, kind):
    def sub(match):
        color = parse_color(match.group(0))
        if color is None or color == 'currentColor' or not hasattr(color, 'alpha'):
            return match.group(0)
        return map_color(color, kind)
    return COLOR_RE.sub(sub, value)


def declarations_of(rule):
    return [d for d in tinycss2.parse_declaration_list(rule.content, skip_comments=True, skip_whitespace=True)
            if d.type == 'declaration']


def prefix_selector(selector_text):
    parts = []
    for sel in selector_text.split(','):
        sel = sel.strip()
        if not sel:
            continue
        if sel in (':root', 'html', 'body'):
            parts.append(PREFIX if sel != 'body' else f'{PREFIX} body')
        elif sel.startswith(':root'):
            parts.append(PREFIX + sel[5:])
        elif sel.startswith('html'):
            parts.append(PREFIX + sel[4:])
        else:
            parts.append(f'{PREFIX} {sel}')
    return ', '.join(parts)


ACCENT_PATHS = set()


def clean_path(sel):
    return re.sub(r'::?[a-z-]+(\([^)]*\))?', '', sel).strip()


def collect_accent_classes(rules):
    """Repère les sélecteurs dont le fond est une couleur d'accent (vert plein, rouge plein...) :
    les textes et bordures de ces éléments (et de leurs descendants) restent inchangés."""
    for rule in rules:
        if rule.type == 'at-rule' and rule.lower_at_keyword in ('media', 'supports'):
            collect_accent_classes(tinycss2.parse_rule_list(rule.content, skip_comments=True, skip_whitespace=True))
        elif rule.type == 'qualified-rule':
            sel = tinycss2.serialize(rule.prelude)
            if '::' in sel or ':hover' in sel or 'data-level' in sel:
                continue
            for d in declarations_of(rule):
                if d.lower_name not in BG_PROPS:
                    continue
                raw = tinycss2.serialize(d.value).strip()
                accent = raw in ('var(--green)', 'var(--green-dark)')
                for m in COLOR_RE.finditer(raw):
                    c = parse_color(m.group(0))
                    if c is not None and hasattr(c, 'alpha') and c.alpha > 0.5:
                        _, l, sat = to_hls(c)
                        accent = accent or is_accent(l, sat)
                if accent:
                    for part in sel.split(','):
                        ACCENT_PATHS.add(clean_path(part.strip()))


def in_accent_context(selector_text):
    for part in selector_text.split(','):
        part = clean_path(part.strip())
        for path in ACCENT_PATHS:
            if part == path or part.startswith(path + ' '):
                return True
    return False


def convert_rules(rules):
    out = []
    for rule in rules:
        if rule.type == 'at-rule' and rule.lower_at_keyword in ('media', 'supports'):
            inner = convert_rules(tinycss2.parse_rule_list(rule.content, skip_comments=True, skip_whitespace=True))
            if inner:
                prelude = tinycss2.serialize(rule.prelude).strip()
                out.append(f'@{rule.at_keyword} {prelude}{{\n' + '\n'.join(inner) + '\n}')
        elif rule.type == 'qualified-rule':
            decls = []
            for d in declarations_of(rule):
                kind = prop_kind(d.lower_name)
                if not kind:
                    continue
                raw = tinycss2.serialize(d.value).strip()
                selector_text = tinycss2.serialize(rule.prelude).strip()
                if kind in ('text', 'border') and in_accent_context(selector_text):
                    decls.append(f'{d.name}:{raw}')   # posés sur un fond d'accent : valeur d'origine, ré-affirmée
                    continue
                if kind == 'bg' and re.fullmatch(r'var\(--green(?:-dark)?\)', raw):
                    decls.append(f'{d.name}:{raw}')   # fond vert d'accent défini par variable : ré-affirmé pour passer devant les fonds génériques
                    continue
                if kind == 'text' and re.fullmatch(r'var\(--green(?:-dark)?\)', raw):
                    decls.append(f'{d.name}:var(--green-text)')
                    continue
                if 'var(' in raw and not COLOR_RE.search(raw):
                    continue
                new = convert_value(raw, kind)
                if True:                              # toujours émis : garantit la priorité sur les règles génériques
                    decls.append(f'{d.name}:{new}{" !important" if d.important else ""}')
            if decls:
                sel = prefix_selector(tinycss2.serialize(rule.prelude).strip())
                out.append(f'{sel}{{{";".join(decls)}}}')
    return out


def main():
    source = (ROOT / 'styles.css').read_text(encoding='utf-8')
    rules = tinycss2.parse_stylesheet(source, skip_comments=True, skip_whitespace=True)
    collect_accent_classes(rules)
    generated = convert_rules(rules)
    tweaks_path = ROOT / 'tools' / 'dark-tweaks.css'
    tweaks = tweaks_path.read_text(encoding='utf-8') if tweaks_path.exists() else ''
    header = '/* GÉNÉRÉ par tools/build-dark.py à partir de styles.css : ne pas modifier à la main (retouches : tools/dark-tweaks.css). */\n'
    (ROOT / 'dark.css').write_text(header + '\n'.join(generated) + '\n/* Retouches manuelles */\n' + tweaks, encoding='utf-8')
    print(f'dark.css : {len(generated)} règles générées')


if __name__ == '__main__':
    main()
