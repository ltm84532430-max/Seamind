use rusqlite::Connection;
use seamind_core::learning_tasks::{
    self as core, Habit, HabitCategory, HabitCategoryInput, HabitInput, HabitOccurrenceInput,
    HabitSnapshot, ImportPlan, ImportResult, PlanInput, SyncImportRequest, Task, TaskInput,
    TaskOrderUpdate, TaskSnapshot, TaskTag, TaskTagInput, TimeLog, TimeLogInput, WorklogSummary,
};
use tauri::{AppHandle, Manager};

const DATABASE_FILE: &str = "learning-tasks.sqlite3";

fn db_error(error: impl std::fmt::Display) -> String {
    format!("任务数据库操作失败：{error}")
}

fn open(app: &AppHandle) -> Result<Connection, String> {
    let dir = app.path().app_local_data_dir().map_err(db_error)?;
    std::fs::create_dir_all(&dir).map_err(db_error)?;
    core::open_path(&dir.join(DATABASE_FILE))
}

#[tauri::command(async)]
pub fn learning_tasks_snapshot(app: AppHandle) -> Result<TaskSnapshot, String> {
    core::snapshot(&open(&app)?)
}

#[tauri::command(async)]
pub fn learning_tasks_habits_snapshot(
    app: AppHandle,
    from_date: String,
    to_date: String,
) -> Result<HabitSnapshot, String> {
    core::habit_snapshot(&open(&app)?, &from_date, &to_date)
}

#[tauri::command(async)]
pub fn learning_tasks_habits_save(app: AppHandle, input: HabitInput) -> Result<Habit, String> {
    core::write_habit(&open(&app)?, &input, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_habits_set_active(
    app: AppHandle,
    id: String,
    active: bool,
) -> Result<(), String> {
    core::set_habit_active(&open(&app)?, &id, active)
}

#[tauri::command(async)]
pub fn learning_tasks_habits_set_occurrence(
    app: AppHandle,
    input: HabitOccurrenceInput,
) -> Result<(), String> {
    core::set_habit_occurrence(&open(&app)?, &input)
}

#[tauri::command(async)]
pub fn learning_tasks_habits_save_category(
    app: AppHandle,
    input: HabitCategoryInput,
) -> Result<HabitCategory, String> {
    core::write_habit_category(&open(&app)?, &input, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_habits_delete_category(app: AppHandle, id: String) -> Result<(), String> {
    core::delete_habit_category(&open(&app)?, &id)
}

#[tauri::command(async)]
pub fn learning_tasks_habits_delete(app: AppHandle, id: String) -> Result<(), String> {
    core::delete_habit(&open(&app)?, &id)
}

#[tauri::command(async)]
pub fn learning_tasks_save_plan(app: AppHandle, input: PlanInput) -> Result<TaskSnapshot, String> {
    let conn = open(&app)?;
    core::write_plan(&conn, &input, core::now())?;
    core::snapshot(&conn)
}

#[tauri::command(async)]
pub fn learning_tasks_delete_plan(app: AppHandle, id: String) -> Result<TaskSnapshot, String> {
    core::delete_plan(&open(&app)?, &id)
}

#[tauri::command(async)]
pub fn learning_tasks_save_task(app: AppHandle, input: TaskInput) -> Result<Task, String> {
    core::save_task(&open(&app)?, &input, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_delete_task(app: AppHandle, id: String) -> Result<(), String> {
    core::delete_task(&open(&app)?, &id)
}

#[tauri::command(async)]
pub fn learning_tasks_import_plan(
    app: AppHandle,
    draft: ImportPlan,
) -> Result<ImportResult, String> {
    core::import_plan(&open(&app)?, &draft, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_sync_plan(
    app: AppHandle,
    request: SyncImportRequest,
) -> Result<ImportResult, String> {
    core::import_plan_with_target(
        &open(&app)?,
        &request.source,
        request.target_plan_id.as_deref(),
        request.new_plan_title.as_deref(),
        request.create_new,
        request.source_order,
        core::now(),
    )
}

#[tauri::command(async)]
pub fn learning_tasks_archive_done(
    app: AppHandle,
    plan_id: Option<String>,
) -> Result<usize, String> {
    core::archive_done(&open(&app)?, plan_id.as_deref(), core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_unarchive_task(app: AppHandle, id: String) -> Result<(), String> {
    core::unarchive_task(&open(&app)?, &id, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_archive_task(app: AppHandle, id: String) -> Result<(), String> {
    core::archive_task_by_id(&open(&app)?, &id, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_save_tag(app: AppHandle, input: TaskTagInput) -> Result<TaskTag, String> {
    core::save_tag(&open(&app)?, &input, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_delete_tag(app: AppHandle, id: String) -> Result<(), String> {
    core::delete_tag(&open(&app)?, &id)
}

#[tauri::command(async)]
pub fn learning_tasks_record_time_log(
    app: AppHandle,
    input: TimeLogInput,
) -> Result<TimeLog, String> {
    core::record_time_log(&open(&app)?, &input, core::now())
}

#[tauri::command(async)]
pub fn learning_tasks_worklog(
    app: AppHandle,
    from_date: String,
    to_date: String,
) -> Result<WorklogSummary, String> {
    core::query_worklog(&open(&app)?, &from_date, &to_date)
}

#[tauri::command(async)]
pub fn learning_tasks_reorder(
    app: AppHandle,
    updates: Vec<TaskOrderUpdate>,
) -> Result<(), String> {
    core::reorder_tasks(&open(&app)?, &updates, core::now())
}
