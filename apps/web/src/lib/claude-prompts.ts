/**
 * Ready-made prompts, offered by the MCP server. In Claude they show up as
 * things to pick (type `/` in Claude Code, `+` in the Claude apps), and the
 * CRM's own "Ask Claude" buttons use the same words. They replace the
 * features that used to call Claude with an API key: the thinking happens in
 * the user's own Claude, and the CRM only answers its tools.
 *
 * A prompt holds instructions, never data, so there is nothing in it to hide.
 */

export interface PromptArg {
  name: string;
  description: string;
  required?: boolean;
}

export interface Prompt {
  name: string;
  title: string;
  description: string;
  /** Needs a key that can change things. */
  write: boolean;
  args: PromptArg[];
  text: (a: Record<string, string>) => string;
}

const VOICE =
  'Write plainly and warmly, like a thoughtful friend with a good memory. Use only what is in the CRM; never invent facts, names, dates or events.';
const TEXT_STYLE =
  'Write in my voice, in the first person: casual and friendly, one to three sentences, no "Dear", no sign-off, no hashtags, at most one emoji. Mention something specific from the notes when there is something good to mention, so it doesn’t read like a mass message.';
const DRAFT_ONLY =
  'Texts are saved as drafts only. Tell me they’re waiting on the Send page of my CRM; don’t say anything was sent.';

const PERSON: PromptArg = {
  name: 'person',
  description: 'Who: a name, email or phone',
  required: true,
};

export const PROMPTS: Prompt[] = [
  {
    name: 'catch_me_up',
    title: 'Catch me up on someone',
    description: 'A short brief before you see them.',
    write: false,
    args: [PERSON],
    text: (a) => `Catch me up on ${a.person} before I see them, using my CRM.

Look them up with get_person. Then write one short paragraph (3 to 5 sentences, no headings or bullets): who they are to me, what’s been going on in their life lately, anything open (a promise, a follow-up, news to ask about) and when we last spoke. If the notes are thin, say so briefly instead of padding. ${VOICE}`,
  },
  {
    name: 'talking_points',
    title: 'What to talk about next time',
    description: 'Up to five things to bring up, from your notes.',
    write: true,
    args: [PERSON],
    text: (a) => `Suggest what to bring up the next time I talk to ${a.person}.

Look them up with get_person. Suggest up to 5 things: follow-ups on news in the notes (a new job, a move, a trip, a kid’s milestone), questions about plans they mentioned, things I promised. Each is a short line in my voice, under 12 words, like "Ask how the Austin move went". Skip what is already in their talking points, and give me fewer rather than generic filler. Ask which to keep, then save those with add_talking_point. ${VOICE}`,
  },
  {
    name: 'draft_text',
    title: 'Draft a text to someone',
    description: 'A check-in text from your notes, saved as a draft.',
    write: true,
    args: [
      PERSON,
      { name: 'about', description: 'What it’s about (optional): their new job, grabbing dinner' },
    ],
    text: (
      a,
    ) => `Draft a text I could send to ${a.person}${a.about ? ` about ${a.about}` : ' to check in'}.

Look them up with get_person first. ${TEXT_STYLE} Show it to me, and save it with save_text_draft when I’m happy with it. ${DRAFT_ONLY}`,
  },
  {
    name: 'plan_my_week',
    title: 'Plan my week',
    description: 'Who to reach, on which day, with a text written for each.',
    write: true,
    args: [],
    text: () => `Be my chief of staff and plan who I should reach out to this week.

1. Get the plan with get_week_plan, and check waiting_on_you and upcoming_dates.
2. For each person in the plan, read get_person and write the text I could send that day. ${TEXT_STYLE} A birthday gets a birthday message.
3. If there’s a dinner, write one short group invite.
4. Save it all with update_week_plan, including a focus line: one or two sentences on what matters most this week.
5. Show me the week by day with each text, and ask what to change.
6. Only when I say it looks good, call approve_week_plan. ${DRAFT_ONLY}

${VOICE}`,
  },
  {
    name: 'today',
    title: 'What should I do today?',
    description: 'Who’s due, who’s waiting on you, reminders and birthdays.',
    write: false,
    args: [],
    text: () => `What should I do about my people today?

Check whats_due, waiting_on_you, upcoming_dates for the next 7 days, list_open_loops and meetings_to_debrief. Give me a short list, most important first, at most 7 things, each with who and why in one line. Then offer to do the ones you can. ${VOICE}`,
  },
  {
    name: 'log_this',
    title: 'Log what happened',
    description: 'One line about a call, meetup or fact, filed in the right places.',
    write: true,
    args: [
      {
        name: 'what',
        description: 'Coffee with Sarah from Stripe, follow up in 2 weeks',
        required: true,
      },
    ],
    text: (a) => `Log this in my CRM: "${a.what}"

Work out who it’s about (search_people first; add someone new only if they aren’t there, and tell me), how we were in touch, and any follow-up it asks for. If we were in touch, use log_touch with the details in its note. If it’s only a fact to remember, use add_note. Add a reminder only if the line asks for one. Never add anything the line doesn’t say. Then tell me in one line what you saved.`,
  },
  {
    name: 'debrief',
    title: 'Debrief a meeting',
    description: 'Sort how it went, or a transcript, into notes and reminders per person.',
    write: true,
    args: [
      {
        name: 'what_happened',
        description: 'What you talked about, or leave empty to use a waiting meeting or transcript',
      },
    ],
    text: (a) => `${
      a.what_happened
        ? `Help me save how this went: "${a.what_happened}"`
        : 'Help me debrief my recent meetings. Get them with meetings_to_debrief, and start with the newest. If it has a transcript, use that; if not, ask me how it went.'
    }

Match everyone to people in my CRM with search_people, and ask me about anyone you can’t place. Then draft, for each person: a short note of what’s worth remembering about them, things to talk about next time, and reminders for what I promised (with a day if one was said). Only my own to-dos become reminders. Show me the draft. When I say yes, save it: one log_touch for everyone who was there, then add_note, add_talking_point and add_reminder. ${VOICE}`,
  },
  {
    name: 'ask',
    title: 'Ask about my people',
    description: '“Founders in Austin I haven’t talked to in 3 months”, “Who just had a baby?”',
    write: false,
    args: [{ name: 'question', description: 'Your question, in plain words', required: true }],
    text: (a) => `Answer this from my CRM: "${a.question}"

For questions about who someone is or when we last talked, use search_people with its filters (roles, places, companies, not_in_touch_days). For questions about what’s going on in people’s lives, use search_notes with many related words, and keep only results that really answer it. Say who and why in one line each, best first. If nobody fits, say so.`,
  },
  {
    name: 'close_loops',
    title: 'Close my open loops',
    description: 'Find promises you made and haven’t kept yet.',
    write: true,
    args: [],
    text: () => `Find promises I made and haven’t kept.

1. Get list_open_loops, then read recent_notes for the last 14 days and look for ones the list missed: things I said I’d send, introduce, ask or do. Only my own to-dos, not what the other person will do. Skip anything already done and vague wishes like "should catch up sometime".
2. Save the ones you find with add_open_loop, quoting the exact words.
3. Go through them with me, oldest first. For each, ask whether to set a reminder, mark it done or drop it, and use close_open_loop.`,
  },
  {
    name: 'draft_follow_ups',
    title: 'Write my follow-ups',
    description: 'Better drafts for people you just met.',
    write: true,
    args: [],
    text: () => `Write my follow-ups to people I met recently.

Get them with follow_ups_due and read get_person for each. Write a warm, short message for the step it’s on (a thank-you, a check-in a few weeks later, or asking to grab coffee). ${TEXT_STYLE} Show me all of them, change what I ask, then save each with save_text_draft. ${DRAFT_ONLY}`,
  },
  {
    name: 'tidy_up',
    title: 'Tidy up my CRM',
    description: 'Duplicates, people you never talked to, old reminders.',
    write: true,
    args: [],
    text: () => `Help me tidy my CRM.

Get find_things_to_tidy. Then, one kind at a time:
- Duplicates: show me both records side by side and say whether you think they’re the same person. Merge with merge_people only after I say yes to that pair, because merging can’t be undone. Use not_duplicates when I say no.
- People I’ve never been in touch with: suggest who to archive, and use change_many for the ones I pick.
- Old reminders: ask whether to complete, snooze or keep them.
Finish with what changed, in a line or two.`,
  },
  {
    name: 'change_many',
    title: 'Change many people at once',
    description: '“Snooze everyone in Network till January”, in your own words.',
    write: true,
    args: [{ name: 'change', description: 'What to change, and for whom', required: true }],
    text: (a) => `Do this in my CRM: "${a.change}"

Check the names of circles and tags with list_tags_and_circles. Preview it with change_many (without apply), tell me who and how many it would change, and apply it only after I say yes. If it can’t be done as one change, say so and suggest the closest thing.`,
  },
  {
    name: 'add_from_photo',
    title: 'Add someone from a photo',
    description: 'A business card, badge or LinkedIn screenshot you attach.',
    write: true,
    args: [{ name: 'where', description: 'Where you met (optional)' }],
    text: (
      a,
    ) => `Add the person in the picture to my CRM. If I haven’t attached one, ask me for a photo of the card, badge or profile.

Read their details exactly as printed: name (not the company’s name), company, job title, email, phone (mobile if there are several), LinkedIn or website, and city. Show me what you read, and add them with add_person when I say yes${a.where ? `, with a note that we met at ${a.where}` : ''}. Leave out anything you can’t read clearly.`,
  },
];

/** The words of a prompt, for the CRM's "Ask Claude" buttons. */
export function promptText(name: string, args: Record<string, string> = {}): string {
  const p = PROMPTS.find((x) => x.name === name);
  if (!p) throw new Error(`No prompt called ${name}`);
  return p.text(args);
}
