//! Project tasks cannot keep editing after the owning app process exits on Windows.
use std::{
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    process::Child,
};
use windows_sys::Win32::{
    Foundation::INVALID_HANDLE_VALUE,
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
        },
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME},
    },
};
pub(crate) struct Job(OwnedHandle);
impl Job {
    pub(crate) fn new() -> Result<Self, &'static str> {
        unsafe {
            let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if raw.is_null() {
                return Err("Could not protect the Codex process lifetime.");
            }
            let job = Self(OwnedHandle::from_raw_handle(raw));
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                raw,
                JobObjectExtendedLimitInformation,
                &limits as *const _ as *const _,
                std::mem::size_of_val(&limits) as u32,
            ) == 0
            {
                return Err("Could not protect the Codex process lifetime.");
            }
            Ok(job)
        }
    }
    /// The caller creates the process suspended: no repository code runs before assignment.
    pub(crate) fn start(&self, child: &Child) -> Result<(), &'static str> {
        unsafe {
            if AssignProcessToJobObject(self.0.as_raw_handle(), child.as_raw_handle()) == 0 {
                return Err("Could not attach Codex to its protected process group.");
            }
            let raw = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
            if raw == INVALID_HANDLE_VALUE {
                return Err("Could not start the protected Codex process.");
            }
            let snapshot = OwnedHandle::from_raw_handle(raw);
            let mut entry = THREADENTRY32 {
                dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
                ..Default::default()
            };
            let mut found = Thread32First(snapshot.as_raw_handle(), &mut entry) != 0;
            while found {
                if entry.th32OwnerProcessID == child.id() {
                    let raw_thread = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID);
                    if raw_thread.is_null() {
                        return Err("Could not start the protected Codex process.");
                    }
                    let thread = OwnedHandle::from_raw_handle(raw_thread);
                    if ResumeThread(thread.as_raw_handle()) == u32::MAX {
                        return Err("Could not start the protected Codex process.");
                    }
                    return Ok(());
                }
                found = Thread32Next(snapshot.as_raw_handle(), &mut entry) != 0;
            }
            Err("Could not find the protected Codex process thread.")
        }
    }
}
