"""The quick rules reference on the GM screen and in search. Short summaries in our own words of rules in
the System Reference Document (5.1 for 2014, 5.2.1 for 2024; both CC BY 4.0). `only` marks a rule that
belongs to one ruleset; everything else reads the same in both."""

ATTRIBUTION = ("Summarized from the System Reference Documents 5.1 and 5.2.1 by Wizards of the Coast LLC, "
               "available under the Creative Commons Attribution 4.0 International License.")


def _r(group, name, text, only=""):
    return {"group": group, "name": name, "text": text, "only": only}


RULES = [
    _r("Conditions", "Blinded", "Can't see and fails any check that needs sight. Its attacks have disadvantage; attacks against it have advantage."),
    _r("Conditions", "Charmed", "Can't attack the charmer or target them with harmful abilities or magic. The charmer has advantage on social checks with it."),
    _r("Conditions", "Deafened", "Can't hear and fails any check that needs hearing."),
    _r("Conditions", "Frightened", "Disadvantage on ability checks and attacks while it can see what it fears. Can't willingly move closer to it."),
    _r("Conditions", "Grappled", "Speed is 0. Ends if the grappler is incapacitated or the two are moved apart.", "2014"),
    _r("Conditions", "Grappled", "Speed is 0. Disadvantage on attacks against anyone but the grappler. The grappler can drag it, at extra movement cost unless it's tiny or two sizes smaller.", "2024"),
    _r("Conditions", "Incapacitated", "Can't take actions or reactions.", "2014"),
    _r("Conditions", "Incapacitated", "No actions, bonus actions or reactions. Concentration breaks, it can't speak, and it has disadvantage on initiative if this happens as it rolls.", "2024"),
    _r("Conditions", "Invisible", "Can't be seen without magic or special senses. Its attacks have advantage; attacks against it have disadvantage."),
    _r("Conditions", "Paralyzed", "Incapacitated, can't move or speak. Fails Strength and Dexterity saves. Attacks against it have advantage, and a hit from within 5 ft. is a critical hit."),
    _r("Conditions", "Petrified", "Turned to stone: incapacitated and unaware. Attacks against it have advantage, it fails Strength and Dexterity saves, resists all damage, and is immune to poison."),
    _r("Conditions", "Poisoned", "Disadvantage on attack rolls and ability checks."),
    _r("Conditions", "Prone", "Can only crawl, or stand up for half its speed. Its attacks have disadvantage. Attacks from within 5 ft. have advantage; from farther away, disadvantage."),
    _r("Conditions", "Restrained", "Speed is 0. Its attacks have disadvantage and attacks against it have advantage. Disadvantage on Dexterity saves."),
    _r("Conditions", "Stunned", "Incapacitated. Fails Strength and Dexterity saves. Attacks against it have advantage."),
    _r("Conditions", "Unconscious", "Incapacitated, prone, unaware, drops what it holds. Fails Strength and Dexterity saves. Attacks have advantage, and a hit from within 5 ft. is a critical hit."),
    _r("Conditions", "Exhaustion", "Adds up by level. 1: disadvantage on ability checks. 2: speed halved. 3: disadvantage on attacks and saves. 4: max HP halved. 5: speed 0. 6: death. A long rest removes one level.", "2014"),
    _r("Conditions", "Exhaustion", "Each level: −2 on every d20 roll and −5 ft. speed. Six levels is death. A long rest removes one level.", "2024"),
    _r("Actions", "Dash", "Move again, up to your speed."),
    _r("Actions", "Disengage", "Your movement doesn't provoke opportunity attacks this turn."),
    _r("Actions", "Dodge", "Until your next turn, attacks against you have disadvantage if you can see the attacker, and you have advantage on Dexterity saves."),
    _r("Actions", "Help", "Give someone advantage on their next check, or on their next attack against a creature within 5 ft. of you."),
    _r("Actions", "Hide", "Dexterity (Stealth) against the passive Perception of whoever might notice you.", "2014"),
    _r("Actions", "Hide", "Needs heavy obscurement, or three-quarters or total cover, out of any enemy's sight. DC 15 Dexterity (Stealth); your total is the DC to find you.", "2024"),
    _r("Actions", "Ready", "Pick a trigger and an action. When it happens before your next turn, use your reaction to do it. A readied spell needs concentration."),
    _r("Actions", "Search", "Look for something: Wisdom (Perception) or Intelligence (Investigation)."),
    _r("Actions", "Grapple", "In place of one attack: your Athletics against their Athletics or Acrobatics. They can be at most one size larger than you.", "2014"),
    _r("Actions", "Grapple", "With an unarmed strike: they make a Strength or Dexterity save (their choice) against 8 + your Strength modifier + proficiency. At most one size larger than you.", "2024"),
    _r("Actions", "Shove", "In place of one attack: your Athletics against their Athletics or Acrobatics. Win: push 5 ft. or knock prone.", "2014"),
    _r("Actions", "Shove", "With an unarmed strike: they save (Strength or Dexterity) against 8 + your Strength modifier + proficiency, or go prone or 5 ft. back.", "2024"),
    _r("Actions", "Opportunity attack", "When a creature you can see leaves your reach, use your reaction for one melee attack against it."),
    _r("Combat", "Cover", "Half: +2 AC and Dexterity saves. Three-quarters: +5. Total: can't be targeted directly."),
    _r("Combat", "Two-weapon fighting", "Attack with a light melee weapon, then use a bonus action to attack with another in the other hand, without adding your ability modifier to the damage."),
    _r("Combat", "Concentration", "Taking damage: Constitution save, DC 10 or half the damage, whichever is higher (2024: at most 30). Also ends if incapacitated or on casting another concentration spell."),
    _r("Combat", "Death saves", "At 0 HP, d20 at the start of your turn. 10 or more succeeds; three successes is stable, three failures is death. A 1 is two failures. A 20 is 1 HP. Damage at 0 HP is one failure, a critical hit two."),
    _r("Combat", "Surprise", "Surprised: no move or action on your first turn, and no reaction until it ends.", "2014"),
    _r("Combat", "Surprise", "Surprised: disadvantage on your initiative roll.", "2024"),
    _r("Combat", "Falling", "1d6 bludgeoning for every 10 ft., up to 20d6. You land prone."),
    _r("Combat", "Suffocating", "You can hold your breath for 1 + your Constitution modifier minutes (at least 30 seconds)."),
    _r("Checks", "Difficulty classes", "Very easy 5 · Easy 10 · Medium 15 · Hard 20 · Very hard 25 · Nearly impossible 30."),
    _r("Checks", "Passive checks", "10 + all modifiers. +5 with advantage, −5 with disadvantage."),
    _r("Checks", "Advantage", "Roll two d20s, keep the higher (disadvantage: the lower). They never stack, and one of each cancels out."),
    _r("Checks", "Working together", "The one leading rolls with advantage. For a group check, it works if at least half the group succeeds."),
    _r("Travel", "Travel pace", "Fast: 4 miles an hour, 30 a day. Normal: 3 an hour, 24 a day. Slow: 2 an hour, 18 a day."),
    _r("Travel", "Light", "Bright: see normally. Dim: disadvantage on Perception checks that use sight. Dark: effectively blinded. A torch gives 20 ft. bright and 20 ft. dim for an hour."),
    _r("Travel", "Carrying", "You can carry 15 × your Strength score in pounds, and push, drag or lift twice that."),
    _r("Travel", "Food and water", "A pound of food and a gallon of water a day (twice the water in the heat)."),
    _r("Resting", "Short rest", "At least 1 hour. Spend hit dice: roll each, add your Constitution modifier, and heal that much."),
    _r("Resting", "Long rest", "At least 8 hours. All HP, half your hit dice, all spell slots, one level of exhaustion. Once every 24 hours.", "2014"),
    _r("Resting", "Long rest", "At least 8 hours. All HP, all your hit dice, all spell slots, one level of exhaustion. Then 16 hours before the next.", "2024"),
]


def for_ruleset(ruleset):
    return [r for r in RULES if r["only"] in ("", ruleset)]
