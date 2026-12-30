//! Native adapters for Jira. All HTTP and credential store work stays off the UI thread.
use inlark_tauri_preview::jira::{
    Account, Board, BoardNames, Branches, Comment, CommentPage, CommentPart, Error, JiraState,
    Person, Relation, ReleaseName, Result, Team, Ticket, TicketDetail, TicketPage, TicketQuery,
    Transition,
};
use std::{collections::HashMap, sync::Arc};
use tauri::{ipc::Response, State};

type Jira<'a> = State<'a, Arc<JiraState>>;

async fn run<T: Send + 'static>(
    jira: Jira<'_>,
    work: impl FnOnce(&JiraState) -> Result<T> + Send + 'static,
) -> Result<T> {
    let jira = jira.inner().clone();
    tauri::async_runtime::spawn_blocking(move || work(&jira))
        .await
        .map_err(|_| Error::other("Jira stopped responding. Try again."))?
}

#[tauri::command]
pub async fn jira_status(jira: Jira<'_>) -> Result<Option<Account>> {
    run(jira, |jira| jira.status()).await
}

#[tauri::command]
pub async fn jira_connect(
    jira: Jira<'_>,
    site: String,
    email: String,
    token: String,
) -> Result<Account> {
    run(jira, move |jira| jira.connect(&site, &email, &token)).await
}

#[tauri::command]
pub async fn jira_disconnect(jira: Jira<'_>) -> Result<()> {
    run(jira, |jira| jira.disconnect()).await
}

#[tauri::command]
pub async fn jira_tickets(jira: Jira<'_>, query: TicketQuery) -> Result<TicketPage> {
    run(jira, move |jira| jira.tickets(&query)).await
}

#[tauri::command]
pub async fn jira_ticket(jira: Jira<'_>, key: String) -> Result<TicketDetail> {
    run(jira, move |jira| jira.ticket(&key)).await
}

#[tauri::command]
pub async fn jira_image(jira: Jira<'_>, id: String, thumbnail: bool) -> Result<Response> {
    run(jira, move |jira| jira.image(&id, thumbnail))
        .await
        .map(Response::new)
}

#[tauri::command]
pub async fn jira_media(
    jira: Jira<'_>,
    attachments: Vec<String>,
) -> Result<HashMap<String, String>> {
    run(jira, move |jira| jira.media(&attachments)).await
}

#[tauri::command]
pub async fn jira_comments(jira: Jira<'_>, key: String, start: u32) -> Result<CommentPage> {
    run(jira, move |jira| jira.comments(&key, start)).await
}

#[tauri::command]
pub async fn jira_comment(
    jira: Jira<'_>,
    key: String,
    parts: Vec<CommentPart>,
    internal: bool,
) -> Result<Comment> {
    run(jira, move |jira| jira.comment(&key, &parts, internal)).await
}

#[tauri::command]
pub async fn jira_people(jira: Jira<'_>, key: String, text: String) -> Result<Vec<Person>> {
    run(jira, move |jira| jira.people_for(&key, &text)).await
}

#[tauri::command]
pub async fn jira_transitions(jira: Jira<'_>, key: String) -> Result<Vec<Transition>> {
    run(jira, move |jira| jira.transitions(&key)).await
}

#[tauri::command]
pub async fn jira_transition(
    jira: Jira<'_>,
    key: String,
    id: String,
    resolution: Option<String>,
) -> Result<Ticket> {
    run(jira, move |jira| {
        jira.transition(&key, &id, resolution.as_deref())
    })
    .await
}

#[tauri::command]
pub async fn jira_watch(jira: Jira<'_>, key: String, watching: bool) -> Result<Ticket> {
    run(jira, move |jira| jira.watch(&key, watching)).await
}

#[tauri::command]
pub async fn jira_assign_to_me(jira: Jira<'_>, key: String) -> Result<Ticket> {
    run(jira, move |jira| jira.assign_to_me(&key)).await
}

#[tauri::command]
pub async fn jira_boards(
    jira: Jira<'_>,
    text: String,
    project: Option<String>,
    start: u32,
) -> Result<BoardNames> {
    run(jira, move |jira| {
        jira.boards(&text, project.as_deref(), start)
    })
    .await
}

#[tauri::command]
pub async fn jira_board(jira: Jira<'_>, id: String) -> Result<Board> {
    run(jira, move |jira| jira.board(&id)).await
}

#[tauri::command]
pub async fn jira_sprints(
    jira: Jira<'_>,
    board: String,
) -> Result<Vec<inlark_tauri_preview::jira::BoardSprint>> {
    run(jira, move |jira| jira.sprints(&board)).await
}

#[tauri::command]
pub async fn jira_branches(jira: Jira<'_>, id: String) -> Result<Branches> {
    run(jira, move |jira| jira.branches(&id)).await
}

#[tauri::command]
pub async fn jira_teams(jira: Jira<'_>) -> Result<Vec<Team>> {
    run(jira, |jira| jira.teams()).await
}

#[tauri::command]
pub async fn jira_releases(jira: Jira<'_>) -> Result<Vec<ReleaseName>> {
    run(jira, |jira| jira.releases()).await
}

#[tauri::command]
pub async fn jira_release_names(jira: Jira<'_>, text: String) -> Result<Vec<String>> {
    run(jira, move |jira| jira.release_names(&text)).await
}

#[tauri::command]
pub async fn jira_relations(jira: Jira<'_>) -> Result<Vec<Relation>> {
    run(jira, |jira| jira.relations()).await
}

#[tauri::command]
pub async fn jira_link(
    jira: Jira<'_>,
    key: String,
    other: String,
    kind: String,
    outward: bool,
) -> Result<TicketDetail> {
    run(jira, move |jira| jira.link(&key, &other, &kind, outward)).await
}

#[tauri::command]
pub async fn jira_unlink(jira: Jira<'_>, key: String, link: String) -> Result<TicketDetail> {
    run(jira, move |jira| jira.unlink(&key, &link)).await
}

#[tauri::command]
pub async fn jira_labels(jira: Jira<'_>, text: String) -> Result<Vec<String>> {
    run(jira, move |jira| jira.labels(&text)).await
}

#[tauri::command]
pub async fn jira_label(
    jira: Jira<'_>,
    key: String,
    label: String,
    add: bool,
) -> Result<TicketDetail> {
    run(jira, move |jira| jira.label(&key, &label, add)).await
}
