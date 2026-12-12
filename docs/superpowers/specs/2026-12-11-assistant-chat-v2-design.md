# AI Assistant chat v2: design (round 2, part A)

Owner-approved on 2026-12-11 (mockup https://claude.ai/artifact/QfJ6eF7pbWAUKka6CabQSN: "Its ok now", then "Go").

## Why
The accountant found the chat hard to use: long answers, system words ("accountant_approved", "the tool"),
explanations of how the system works, and a chat in the middle of the home that pushed the cards down.
The owner also wants the accountant and the CEO to send photos or PDFs (for example a cheque photo plus
"this is to settle xxxx"), to pick the date of a payment (post-dated cheques), and to send late customers a reminder e-mail.

## What the owner decided
1. **New look (accountant home).** The cards come first. A thin bar "اسأل المساعد الذكي…" sits at the bottom.
   Tapping it opens a full-screen chat like WhatsApp: the person's messages in blue bubbles on one side, the
   assistant's in white bubbles on the other. Cards sit inside the chat with تأكيد / إلغاء. Suggestion chips sit
   above the input, with a 📎 button. An × closes the chat.
2. **Name and icon:** "المساعد الذكي" / "AI Assistant", a blue circle with a coin and a check mark. The CEO chat
   gets the same name and icon.
3. **Short, plain answers:** 1–2 lines, no status codes, no "tool", no explanation of internals; say the next step.
4. **Attachments for the accountant and the CEO:** photos or PDFs. The assistant reads them (amount, cheque
   number, bank, date) and can propose a customer or supplier payment, with the attached file used as the receipt.
5. **Payment date:** the accountant chooses it on the payment card.
6. **Reminder e-mail** to late customers.

## Approaches considered (attachments)
- **A. Upload first, send the link (chosen).** The file goes to the existing upload (/api/upload, Vercel Blob) and
  the chat sends Claude the file's link. Small requests (no Vercel body limit), and the same link is the receipt.
- B. Send the file's bytes inside the chat request. Hits the 4.5 MB request limit and uploads twice.
- C. A separate "read this document" step before chatting. Extra round trip and a second screen.

## Technical rulings (mine, D8)
- Only links from our own Blob store are accepted as attachments (same check as receipts); at most 3 per message,
  images or PDF only. Files are shown to Claude for the last 4 messages; older ones become a text note.
  The backup AI (Grok/Groq) cannot see files: it gets a note with the file name.
- A payment or bills card made in a reply after a file was attached carries that file as the suggested receipt;
  the person can still replace it. Confirm re-checks the link as today.
- Payment date: the card prefills today (Cairo). If the assistant read a cheque date, the card shows it as a
  one-tap option. Allowed range: up to one year before or after today. Customer payments did not take a date
  before; the receivable payment code now takes an optional `paymentDate` (same check as payables already have).
  Only the single-payment card gets the date; the bills card keeps today.
- Reminder e-mail: a new card "payment reminder" (accountant chat): the customer's late invoices, sent to the
  customer's e-mail (and accounting e-mail if saved) or an address the person gives. Formal Arabic with English
  below. Sent through the existing Gmail sender; logged in the existing idempotency log so one card never sends
  twice. The late-customer home card gets a "Send reminder" button that asks the assistant for that card.
- The CEO chat keeps its page layout; it gets the new name, icon, short-answer rules, attachments and date.
- No database structure change. No change to auth, roles or RLS.

## Not in this round
E-invoice and report help (waiting for the owner's answer on which part takes the accountant's time).
