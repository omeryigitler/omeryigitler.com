        // --- WORKFLOW HELPERS ---
        function normalizeStage(stage) {
            return WORKFLOW_STAGES.includes(stage) ? stage : 'lead';
        }

        async function updateWorkflow(projectId, stage, meta = {}) {
            if (!db || !projectId) return;
            const normalized = normalizeStage(stage);
            const entry = {
                stage: normalized,
                source: meta.source || 'system',
                at: new Date().toISOString(),
                ...meta
            };
            try {
                await db.collection('projects').doc(projectId).update({
                    workflowStage: normalized,
                    workflowHistory: firebase.firestore.FieldValue.arrayUnion(entry),
                    lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
                });
            } catch (e) {
                console.warn('Workflow update failed:', e.message);
            }
        }

        function setWorkflowUI(stage, approved) {
            const stageEl = document.getElementById('workflow-stage');
            const approveBtn = document.getElementById('workflow-approve-btn');
            if (stageEl) stageEl.innerText = (stage || 'lead').toUpperCase();
            if (approveBtn) {
                approveBtn.disabled = !!approved;
                approveBtn.innerText = approved ? 'FINAL APPROVED' : 'FINAL APPROVAL';
                approveBtn.className = approved
                    ? 'px-5 py-2 rounded-lg bg-green-500/20 text-green-400 border border-green-500/30 text-[10px] font-black uppercase tracking-widest cursor-default'
                    : 'px-5 py-2 rounded-lg bg-taurusGold text-black text-[10px] font-black uppercase tracking-widest hover:bg-white transition-all';
            }
        }

        async function finalApproveProject() {
            const projectId = editingProjectId;
            const project = currentProjectData;
            if (!projectId || !project || phaseSaveBusy) return;
            const confirmed = await systemConfirm('FINAL APPROVAL', 'Confirm final approval and close the workflow?', 'check-circle');
            if (!confirmed || currentProjectData !== project || editingProjectId !== projectId) return;

            try {
                const at = firebase.firestore.FieldValue.serverTimestamp();
                const saved = await saveCompletedProject(projectId, {
                    finalApproved: true,
                    approvedAt: at,
                    lastUpdated: at,
                    workflowStage: 'approved',
                    workflowHistory: firebase.firestore.FieldValue.arrayUnion({
                        stage: 'approved', source: 'admin', at: new Date().toISOString()
                    }),
                    status: 'completed'
                });
                if (!saved || currentProjectData !== project || editingProjectId !== projectId) return;
                project.status = 'completed';
                if (initialProjectInputs) initialProjectInputs['p-status'] = 'completed';
                document.getElementById('p-status').value = 'completed';
                setWorkflowUI('approved', true);
                systemAlert('SUCCESS', 'Project finalized.', 'check-circle');
            } catch (e) {
                console.error('Final approval failed', e);
                systemAlert('ERROR', 'Final approval failed: ' + e.message, 'x-circle');
            }
        }
