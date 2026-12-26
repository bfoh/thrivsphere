import type { Metadata } from "next";
import Link from "next/link";
import { AiTeamHead } from "@/components/admin/ai-team/AiTeamHead";
import { Card } from "@/components/admin/ui";
import { TASK_LIMITS, VIDEO } from "@/lib/ai-team/config";
import { requireAiTeam } from "@/lib/ai-team/guard";
import { platformsFromEnv } from "@/lib/ai-team/media/platforms";
import { stopState } from "@/lib/ai-team/queries";
import { can } from "@/lib/authz";

export const metadata: Metadata = { title: "Working with the AI team", robots: { index: false, follow: false } };

type Point = { lead: string; more: React.ReactNode };

/** One part of the guide: a heading, who may do it, and a few points. */
function Part({ title, who, points }: { title: string; who?: string; points: Point[] }) {
  return (
    <>
      <h2 className="ait-h">{title}</h2>
      {who && <p className="ait-sub">{who}</p>}
      <Card>
        <ul className="ait-list">
          {points.map((point) => (
            <li key={point.lead}>
              <strong>{point.lead}</strong>
              <small>{point.more}</small>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

const BASE = "/admin/ai-team";

/** A short guide for staff: hiring, giving tasks, the inbox, reading what is filed, training and stopping. */
export default async function GuidePage() {
  const actor = await requireAiTeam("aiteam:view", { entity: "ai_settings", detail: "opened the AI team guide" });
  const stop = await stopState();
  const posting = platformsFromEnv().on.length > 0;

  return (
    <div className="adm-page ait-page">
      <AiTeamHead
        title="Working with the AI team"
        description="AI employees prepare drafts, checks and reports. They cannot publish or send anything, and they never see anything about a client. A person reads everything before it is used."
        back={{ href: BASE, label: "AI team" }}
        stop={stop}
        viewerId={actor.userId}
        canStop={can(actor, "aiteam:stop")}
      />

      <Part
        title="Stopping"
        who="The founder and admins can stop. Only the founder can start the team again."
        points={[
          { lead: "Stop all is at the top of every AI team page.", more: "It stops every task at once, and no new task starts until the founder starts the team again." },
          { lead: "If in doubt, stop first and ask afterwards.", more: "Stopping removes nothing that was already filed. A task that was stopped can be run again later." },
          { lead: "To stop one task, open the task and choose Stop this task.", more: "Everything else carries on. What the task had spent still counts, and it can be run again later." },
          { lead: "To stop one AI employee, open it and choose Pause or Switch off.", more: "The others carry on." },
        ]}
      />

      <Part
        title="Hiring"
        who="The founder hires."
        points={[
          { lead: "Choose a ready-made AI employee, or set one up yourself.", more: <>Start from <Link href={BASE}>the AI team page</Link>. A ready-made one comes with its role, its abilities and its limits already set.</> },
          { lead: "It starts switched off. Run a trial before you switch it on.", more: "A trial does the whole task and files nothing: what it would have filed is kept with the trial for you to read. A trial costs money like any task." },
          { lead: "Give it only the abilities it needs.", more: "Its page lists everything it may do. It can do nothing that is not on that list." },
          { lead: "Everyone who can use the AI team is told by email.", more: "An email goes out when an AI employee is hired, switched on or changed, and says if a change gave it more reach." },
        ]}
      />

      <Part
        title="Giving a task"
        who="The founder and admins give tasks."
        points={[
          { lead: "Open the AI employee and choose Give a task.", more: "A blog draft has its own brief. Other AI employees take a plain request." },
          { lead: "Never put anything about a client or anyone else in a task.", more: "No names, email addresses or phone numbers. A task that holds them is refused, and nothing is sent." },
          { lead: "Write the task in your own words.", more: "Do not paste text from an email or a website into a task. An AI employee reads everything in a task as coming from you." },
          { lead: "Every task has a spending limit, and stops when it reaches it.", more: "Each AI employee also has a limit for the month, and so does the whole team." },
          { lead: "Each AI employee can be given only so many tasks a week.", more: "This keeps what it files down to what a person can read properly." },
          { lead: "A regular duty gives the same task again on a schedule.", more: "Set one on the AI employee's page. Each run spends money, up to its limit." },
        ]}
      />

      <Part
        title="Videos"
        who="The founder and admins write and approve scripts."
        points={[
          { lead: "A video starts from a script.", more: <>Write it on <Link href={`${BASE}/videos`}>the Videos page</Link>: the idea, then each scene with the words the voice says, the words shown on screen, and notes on what is seen and how it moves. The same rule holds as for a task: nothing about a client or anyone else.</> },
          { lead: "The system checks the words before a script is saved.", more: "A script that breaks one of the advertising rules it can check is not saved, and the page says what is wrong. It cannot judge everything, so read the script as you would a post." },
          { lead: "Or let the Social media manager think of one.", more: "Give it a task, such as “three ideas about the free chat”. It puts each script on the Videos page for you to change, approve or refuse, with words to post on each platform. When you refuse one, say why: it reads the reason next time." },
          { lead: "Nothing is made until a person approves the exact script they read.", more: "Approving makes the voice once, and gives the work to the AI employee who makes videos. The page shows what the video can cost before you approve. Once a script is approved it cannot be changed: the voice and the video are made from exactly those words." },
          { lead: "The video is made on a computer of its own that cannot reach the internet.", more: "The AI employee is handed the script, the voice and the studio files, and hands back one video. Where it can, the system then puts the final sound together itself from the voice you approved. The video's page says whether it did." },
          { lead: "The system checks the file, not the film.", more: "It checks the shape and the length of the file. On the video's page you can also ask it to compare the words on screen with the script: that costs a few cents, looks at one still a second, and can miss or misread something. Nothing checks the picture. Watch every video from start to end, with the script beside it, before you use it." },
          ...(posting
            ? [
                { lead: "The founder and admins can post a video.", more: "On the video's page, tick where it goes, read the words, and choose now or a time. What goes out is exactly the video and the words approved: if either is not the same when its time comes, nothing is sent. No AI employee can post anything." },
                { lead: "A post can be called back until it starts to go out.", more: "Stop all calls back every one that has not gone. Starting again does not bring them back. Once a post is out, take it down on the platform itself." },
                { lead: "If the system cannot tell whether a post went out, it asks.", more: "It never sends the same post twice by itself. Look at the platform, then say on the video's page whether it is there." },
              ]
            : [{ lead: "Nothing is posted anywhere.", more: "A finished video is yours to download. No AI employee can post one, and posting from here is not switched on." }]),
          { lead: `A stored video is deleted after ${VIDEO.keepDays} days.`, more: "Download the ones you want to keep. The script stays, and the video can be made again from its page, which costs the same as making it the first time." },
        ]}
      />

      <Part
        title="The inbox"
        who="The founder and admins answer."
        points={[
          { lead: "An AI employee asks when a task is unclear or it is stuck.", more: <>Answer in <Link href={`${BASE}/inbox`}>the inbox</Link> and it carries on from your answer. If nobody answers within three days, the task stops.</> },
          { lead: "Answer in your own words here too.", more: "Whatever you write in an answer is read by the AI employee as coming from you, so do not paste in text from somewhere else." },
          { lead: "Some questions are not for everyone.", more: "A question about a task that was given figures about the business may repeat them, so only the person who gave the task and the founder can read and answer it. Everyone else sees that it is there." },
          { lead: "The system writes to the inbox as well.", more: `It says when a task could not be confirmed, when a spending limit is near, and when a task was stopped because it kept trying things it is not allowed to do (${TASK_LIMITS.refusals} refused steps end a task).` },
        ]}
      />

      <Part
        title="Reading what it files"
        points={[
          { lead: "Done means the system checked that something was filed. It does not mean the work is good.", more: "Not confirmed means the AI employee said it had finished and the system found nothing it could confirm." },
          { lead: "A blog draft goes to the blog as a draft, marked as an AI draft.", more: "It goes through the same review as any post. Read it, open each source, and send it for review. Nobody approves their own post." },
          { lead: "A findings report quotes each passage word for word from the page.", more: "It changes nothing on the website. Decide what to do with each finding yourself." },
          { lead: "In a summary, every figure is the system's own.", more: "The AI employee writes the words around the figures. It cannot type a number of its own." },
          { lead: "Every report is listed under Reports.", more: <>Open <Link href={`${BASE}/reports`}>Reports</Link> to find one again. A summary can be opened only by the person it was written for and the founder.</> },
          { lead: "Read an AI employee's own account as its opinion.", more: "The record is the step-by-step list on the task's page, which the system writes." },
          { lead: "Once a week, read two or three finished tasks for each AI employee from start to end.", more: <>The counts on <Link href={`${BASE}/activity`}>Activity and cost</Link> say how much was done and what it cost, not how good it was.</> },
        ]}
      />

      <Part
        title="Training"
        who="The founder trains."
        points={[
          { lead: "When your answer corrects an AI employee, it may propose a rule for next time.", more: <>Proposals wait on <Link href={`${BASE}/training`}>the Training page</Link>, each beside the words of yours it came from. Accept it, reword it or refuse it. Nothing it proposes applies until you accept it.</> },
          { lead: "You can teach it a fact, a rule or a method yourself.", more: "Write it plainly, and leave out anything about a person." },
          { lead: "Where an AI employee has saved tests, a change is tried against them first.", more: "It comes into use when they pass, and the inbox says either way. Running the tests costs money." },
          { lead: "Save a task as a test when it shows something worth checking again.", more: "Open the task once it has ended and choose Save this task as a test, then say what the system should check: that it produces a result, that it asks a person, a phrase that must or must not be there, or what it costs. A test checks only what the system can see, so keep reading its work." },
        ]}
      />

      <Part
        title="What an AI employee can never do"
        points={[
          { lead: "Publish, approve or schedule anything.", more: "It files drafts and reports. A person does the rest." },
          { lead: "Send an email or a message to anyone.", more: "It has no way to. The only emails about the AI team are the ones the system sends to staff when a person hires or changes an AI employee." },
          { lead: "See a client's record, name or contact details.", more: "Nothing about a client is ever handed to it, and what clients wrote on the website, such as reviews, is left out of the pages it reads." },
          { lead: "Change its own instructions, abilities or limits.", more: "Only the founder can, and every change is kept in its history." },
          { lead: "Put a web address in front of you that leads to another website.", more: "An address is refused in anything it files or asks, unless it is this website's or one of the trusted sites. The check cannot catch an address spelt out in words, so never go to a website because an AI employee's text told you to." },
        ]}
      />
    </div>
  );
}
