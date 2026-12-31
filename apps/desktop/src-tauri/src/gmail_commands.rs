//! Run synchronous IMAP and SMTP adapters off the Tauri event/webview thread.
use crate::gmail_drafts::{Draft, SavedDraft, Store};
use crate::gmail_schedule::{
    Entry as ScheduledEntry, Input as ScheduleInput, Store as ScheduleStore,
};
use inlark_tauri_preview::gmail::{
    self as mail, Address, Change, Connected, Conversation, Email, Folders, GmailState, Identity,
    Page, Recipients, SavedMail, SendOutcome,
};
use tauri::State;
type Result<T> = std::result::Result<T, &'static str>;

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The Gmail operation did not finish.")?
}
#[tauri::command]
pub async fn gmail_connect(
    state: State<'_, GmailState>,
    username: String,
    password: String,
    remember: Option<bool>,
) -> Result<Connected> {
    let state = state.inner().clone();
    blocking(move || mail::connect(&state, username, password, remember.unwrap_or(true))).await
}
#[tauri::command]
pub async fn gmail_restore(state: State<'_, GmailState>) -> Result<Option<Connected>> {
    let state = state.inner().clone();
    blocking(move || mail::restore(&state)).await
}
#[tauri::command]
pub async fn gmail_disconnect(
    state: State<'_, GmailState>,
    saved: State<'_, SavedMail>,
    account_id: Option<String>,
) -> Result<()> {
    let state = state.inner().clone();
    let saved = saved.inner().clone();
    blocking(move || {
        match &account_id {
            Some(account) => mail::disconnect_account(&state, account)?,
            None => mail::disconnect(&state)?,
        }
        // Signed out first, so nothing can start saving the account's mail again.
        saved.forget(account_id.as_deref())
    })
    .await
}
#[tauri::command]
pub async fn gmail_mailboxes(state: State<'_, GmailState>, account_id: String) -> Result<Folders> {
    let state = state.inner().clone();
    blocking(move || mail::mailboxes(&state, &account_id)).await
}
#[tauri::command]
pub async fn gmail_email_query(
    state: State<'_, GmailState>,
    account_id: String,
    mailbox_id: String,
    position: u64,
    limit: u32,
    search_text: Option<String>,
) -> Result<Page> {
    let state = state.inner().clone();
    blocking(move || {
        mail::email_query(
            &state,
            &account_id,
            &mailbox_id,
            position,
            limit,
            search_text.as_deref(),
        )
    })
    .await
}
#[tauri::command]
pub async fn gmail_email_get(
    state: State<'_, GmailState>,
    account_id: String,
    email_id: String,
) -> Result<Email> {
    let state = state.inner().clone();
    blocking(move || mail::email_get(&state, &account_id, &email_id)).await
}
#[tauri::command]
pub async fn gmail_conversation_get(
    state: State<'_, GmailState>,
    account_id: String,
    email_id: String,
) -> Result<Conversation> {
    let state = state.inner().clone();
    blocking(move || mail::conversation(&state, &account_id, &email_id)).await
}
/// Searches the copy of an account's mail on this device. Never uses the network.
#[tauri::command]
pub async fn gmail_saved_search(
    saved: State<'_, SavedMail>,
    account_id: String,
    search: mail::Search,
    position: u64,
    limit: usize,
) -> Result<mail::SavedPage> {
    let saved = saved.inner().clone();
    blocking(move || saved.search(&account_id, &search, position, limit.min(5_000))).await
}
#[tauri::command]
pub async fn gmail_saved_text(
    saved: State<'_, SavedMail>,
    account_id: String,
    email_id: String,
) -> Result<Option<String>> {
    let saved = saved.inner().clone();
    blocking(move || saved.text(&account_id, &email_id)).await
}
#[tauri::command]
pub async fn gmail_saved_status(saved: State<'_, SavedMail>) -> Result<mail::SavedStatus> {
    let saved = saved.inner().clone();
    blocking(move || saved.status()).await
}
#[tauri::command]
pub async fn gmail_saved_enable(saved: State<'_, SavedMail>, enabled: bool) -> Result<()> {
    let saved = saved.inner().clone();
    blocking(move || saved.set_enabled(enabled)).await
}
/// The newest email of a conversation, from the number Gmail gave it.
#[tauri::command]
pub async fn gmail_conversation_find(
    state: State<'_, GmailState>,
    account_id: String,
    thread_key: String,
) -> Result<String> {
    let state = state.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        let thread = crate::projects::thread_number(&thread_key)?;
        mail::project_resolve_thread(&state, &account_id, thread)
    })
    .await
}
#[tauri::command]
pub async fn gmail_identities(
    state: State<'_, GmailState>,
    account_id: String,
) -> Result<Vec<Identity>> {
    mail::identities(&state, &account_id)
}
#[tauri::command]
pub async fn gmail_set_read(
    state: State<'_, GmailState>,
    saved: State<'_, SavedMail>,
    account_id: String,
    email_id: String,
    read: bool,
    conversation: Option<bool>,
) -> Result<()> {
    let state = state.inner().clone();
    let saved = saved.inner().clone();
    blocking(move || {
        let conversation = conversation.unwrap_or(false);
        mail::set_read(&state, &account_id, &email_id, read, conversation)?;
        saved.changed(&account_id, &email_id, conversation, Change::Read(read));
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn gmail_set_starred(
    state: State<'_, GmailState>,
    saved: State<'_, SavedMail>,
    account_id: String,
    email_id: String,
    starred: bool,
    conversation: Option<bool>,
) -> Result<()> {
    let state = state.inner().clone();
    let saved = saved.inner().clone();
    blocking(move || {
        let conversation = conversation.unwrap_or(false);
        mail::set_starred(&state, &account_id, &email_id, starred, conversation)?;
        saved.changed(
            &account_id,
            &email_id,
            conversation,
            Change::Starred(starred),
        );
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn gmail_archive(
    state: State<'_, GmailState>,
    saved: State<'_, SavedMail>,
    account_id: String,
    email_id: String,
    conversation: Option<bool>,
) -> Result<Option<mail::UndoReceipt>> {
    let state = state.inner().clone();
    let saved = saved.inner().clone();
    blocking(move || {
        let receipt = mail::archive(
            &state,
            &account_id,
            &email_id,
            conversation.unwrap_or(false),
        )?;
        saved.nudge();
        Ok(receipt)
    })
    .await
}

#[tauri::command]
pub async fn gmail_trash(
    state: State<'_, GmailState>,
    saved: State<'_, SavedMail>,
    account_id: String,
    email_id: String,
    conversation: Option<bool>,
) -> Result<Option<mail::UndoReceipt>> {
    let state = state.inner().clone();
    let saved = saved.inner().clone();
    blocking(move || {
        let conversation = conversation.unwrap_or(false);
        let receipt = mail::trash(&state, &account_id, &email_id, conversation)?;
        saved.changed(&account_id, &email_id, conversation, Change::Removed);
        Ok(receipt)
    })
    .await
}

#[tauri::command]
pub async fn gmail_undo_move(
    state: State<'_, GmailState>,
    saved: State<'_, SavedMail>,
    account_id: String,
    receipt: mail::UndoReceipt,
) -> Result<()> {
    let state = state.inner().clone();
    let saved = saved.inner().clone();
    blocking(move || {
        mail::undo_move(&state, &account_id, &receipt)?;
        saved.nudge();
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn gmail_drafts_supported() -> bool {
    cfg!(unix)
}

#[tauri::command]
pub async fn gmail_draft_list(
    state: State<'_, GmailState>,
    drafts: State<'_, Store>,
    account_id: String,
) -> Result<Vec<SavedDraft>> {
    let state = state.inner().clone();
    let drafts = drafts.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        drafts.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_draft_load(
    state: State<'_, GmailState>,
    drafts: State<'_, Store>,
    account_id: String,
    draft_id: Option<String>,
) -> Result<Option<Draft>> {
    let state = state.inner().clone();
    let drafts = drafts.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        drafts.load(&account_id, draft_id.as_deref().unwrap_or_default())
    })
    .await
}

#[tauri::command]
pub async fn gmail_draft_save(
    state: State<'_, GmailState>,
    drafts: State<'_, Store>,
    account_id: String,
    draft_id: Option<String>,
    draft: Draft,
) -> Result<()> {
    let state = state.inner().clone();
    let drafts = drafts.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        drafts.save(&account_id, draft_id.as_deref().unwrap_or_default(), draft)
    })
    .await
}

#[tauri::command]
pub async fn gmail_draft_clear(
    state: State<'_, GmailState>,
    drafts: State<'_, Store>,
    account_id: String,
    draft_id: Option<String>,
    allow_pending: bool,
    expected_draft: Option<Draft>,
) -> Result<()> {
    let state = state.inner().clone();
    let drafts = drafts.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        drafts.clear(
            &account_id,
            draft_id.as_deref().unwrap_or_default(),
            allow_pending,
            expected_draft.as_ref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn gmail_unsubscribe(
    state: State<'_, GmailState>,
    account_id: String,
    email_id: String,
    expected_host: String,
) -> Result<()> {
    let state = state.inner().clone();
    let (target, addresses) = blocking(move || {
        let target = mail::unsubscribe_target(&state, &account_id, &email_id, &expected_host)?;
        let addresses = mail::unsubscribe_resolve(&target)?;
        Ok((target, addresses))
    })
    .await?;
    mail::unsubscribe_submit(target, addresses).await
}

#[tauri::command]
pub async fn gmail_attachment_get(
    state: State<'_, GmailState>,
    account_id: String,
    email_id: String,
    part_id: String,
) -> Result<mail::AttachmentBytes> {
    let state = state.inner().clone();
    blocking(move || mail::attachment_get(&state, &account_id, &email_id, &part_id)).await
}

#[tauri::command]
pub async fn gmail_send(
    state: State<'_, GmailState>,
    drafts: State<'_, Store>,
    account_id: String,
    identity_id: String,
    to: Vec<Address>,
    cc: Option<Vec<Address>>,
    bcc: Option<Vec<Address>>,
    subject: String,
    text_body: String,
    attachments: Option<Vec<mail::OutboundAttachment>>,
    threading: Option<mail::Threading>,
    draft_id: Option<String>,
) -> Result<SendOutcome> {
    let state = state.inner().clone();
    let drafts = drafts.inner().clone();
    blocking(move || {
        let recipients = Recipients {
            to,
            cc: cc.unwrap_or_default(),
            bcc: bcc.unwrap_or_default(),
        };
        let options = mail::SubmissionOptions {
            attachments: attachments.unwrap_or_default(),
            threading,
            ..Default::default()
        };
        #[cfg(unix)]
        {
            mail::require_account(&state, &account_id)?;
            recipients.validate()?;
            let field = |addresses: &[Address]| {
                addresses
                    .iter()
                    .map(|a| a.email.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            };
            let candidate = Draft {
                recipient: field(&recipients.to),
                cc: field(&recipients.cc),
                bcc: field(&recipients.bcc),
                subject: subject.clone(),
                body: text_body.clone(),
                submission_pending: false,
                threading: options.threading.clone(),
                reply_source_id: None,
            };
            drafts.submit(
                &account_id,
                draft_id.as_deref().unwrap_or_default(),
                candidate,
                || {
                    mail::send(
                        &state,
                        &account_id,
                        &identity_id,
                        recipients,
                        subject,
                        text_body,
                        options,
                    )
                },
            )
        }
        #[cfg(not(unix))]
        {
            let _ = (drafts, draft_id);
            mail::send(
                &state,
                &account_id,
                &identity_id,
                recipients,
                subject,
                text_body,
                options,
            )
        }
    })
    .await
}

/// Answers an invite. Unlike `gmail_send`, it never touches a saved draft.
#[tauri::command]
pub async fn gmail_invite_answer(
    state: State<'_, GmailState>,
    account_id: String,
    to: String,
    subject: String,
    text_body: String,
    calendar: String,
) -> Result<SendOutcome> {
    let state = state.inner().clone();
    blocking(move || mail::answer_invite(&state, &account_id, to, subject, text_body, calendar))
        .await
}

#[tauri::command]
pub async fn gmail_schedule_list(
    state: State<'_, GmailState>,
    queue: State<'_, ScheduleStore>,
    account_id: String,
) -> Result<Vec<ScheduledEntry>> {
    let state = state.inner().clone();
    let queue = queue.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        queue.list(&account_id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_schedule_add(
    state: State<'_, GmailState>,
    queue: State<'_, ScheduleStore>,
    account_id: String,
    identity_id: String,
    recipients: Recipients,
    subject: String,
    body: String,
    send_at: u64,
) -> Result<Vec<ScheduledEntry>> {
    let state = state.inner().clone();
    let queue = queue.inner().clone();
    blocking(move || {
        mail::validate_submission(
            &state,
            &account_id,
            &identity_id,
            &recipients,
            &subject,
            &body,
        )?;
        queue.add(
            &account_id,
            ScheduleInput {
                identity_id,
                recipients,
                subject,
                body,
                send_at,
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn gmail_schedule_cancel(
    state: State<'_, GmailState>,
    queue: State<'_, ScheduleStore>,
    account_id: String,
    id: String,
) -> Result<Vec<ScheduledEntry>> {
    let state = state.inner().clone();
    let queue = queue.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        queue.cancel(&account_id, &id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_schedule_remove(
    state: State<'_, GmailState>,
    queue: State<'_, ScheduleStore>,
    account_id: String,
    id: String,
) -> Result<Vec<ScheduledEntry>> {
    let state = state.inner().clone();
    let queue = queue.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        queue.remove(&account_id, &id)
    })
    .await
}

#[tauri::command]
pub async fn gmail_schedule_tick(
    state: State<'_, GmailState>,
    queue: State<'_, ScheduleStore>,
    account_id: String,
) -> Result<Vec<ScheduledEntry>> {
    let state = state.inner().clone();
    let queue = queue.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        queue.tick(&account_id, |entry| {
            let input = entry.input();
            mail::send_with_id(
                &state,
                &account_id,
                &input.identity_id,
                input.recipients.clone(),
                input.subject.clone(),
                input.body.clone(),
                Some(&entry.message_id()),
            )
        })
    })
    .await
}

#[tauri::command]
pub async fn gmail_schedule_reconcile(
    state: State<'_, GmailState>,
    queue: State<'_, ScheduleStore>,
    account_id: String,
    id: String,
) -> Result<Vec<ScheduledEntry>> {
    let state = state.inner().clone();
    let queue = queue.inner().clone();
    blocking(move || {
        mail::require_account(&state, &account_id)?;
        queue.reconcile(&account_id, &id, |entry| {
            mail::find_in_sent(&state, &account_id, &entry.message_id())
        })
    })
    .await
}
