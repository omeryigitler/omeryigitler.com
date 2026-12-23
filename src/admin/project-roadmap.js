        const projectRoadmapPhases = [
            { id: 'p_init', label: 'Initiation Protocol', sub: 'Proposal Signed, Deposit Cleared', icon: 'flag' },
            { id: 'p_design', label: 'Design & Architecture', sub: 'Wireframes, UI Approval', icon: 'pen-tool' },
            { id: 'p_dev', label: 'Core Development', sub: 'Frontend, Backend, Database', icon: 'code' },
            { id: 'p_qa', label: 'Quality Assurance', sub: 'Testing, Bug Fixes, Security', icon: 'shield-check' },
            { id: 'p_deploy', label: 'Live Deployment', sub: 'DNS, SSL, Final Handover', icon: 'rocket' }
        ];
        const phaseReviewLabels = {
            pending: 'Awaiting approval', approved: 'Approved', revision: 'Revision requested', revising: 'In revision'
        };
        const phaseReviewActions = {
            request: 'Record approval request',
            approve: 'Record client approval',
            revise: 'Record revision request',
            start: 'Start revision',
            resubmit: 'Record new submission'
        };
        const phaseReviewTransitions = {
            none: { request: 'pending' },
            pending: { approve: 'approved', revise: 'revision' },
            approved: { revise: 'revision' },
            revision: { start: 'revising', resubmit: 'pending' },
            revising: { resubmit: 'pending' }
        };

        function phaseReviewStatus(phase) {
            const status = phase?.review?.status;
            return Object.hasOwn(phaseReviewLabels, status) ? status : 'none';
        }

        function projectReviewQueues(roadmap) {
            const statuses = projectRoadmapPhases.map(({ id }) => phaseReviewStatus(roadmap?.[id]));
            return {
                approval: statuses.filter(status => status === 'pending').length,
                revisions: statuses.filter(status => status === 'revision' || status === 'revising').length
            };
        }

        function roadmapCompletionBlocked(roadmap, phaseId) {
            const status = phaseReviewStatus(roadmap?.[phaseId]);
            const review = projectReviewQueues(roadmap);
            return (status !== 'none' && status !== 'approved') ||
                (phaseId === 'p_deploy' && (review.approval > 0 || review.revisions > 0));
        }

        // Final approval and manual archiving must check the latest review, even across tabs.
        async function commitProjectPatch(projectId, patch, merge) {
            const ref = db.collection('projects').doc(projectId);
            const saved = await db.runTransaction(async tx => {
                const snapshot = await tx.get(ref);
                if (!snapshot.exists) throw new Error('Project not found.');
                const project = snapshot.data();
                if (project.trashedAt) throw new Error('Project is in Trash.');
                if (patch.status === 'completed' && roadmapCompletionBlocked(project.roadmap, 'p_deploy')) return false;
                if (patch.finalApproved && project.finalApproved && project.status === 'completed') return true;
                tx.update(ref, merge ? merge(project) : patch);
                return true;
            });
            if (!saved) systemAlert('CLIENT REVIEW OPEN',
                'Resolve open approvals and revisions in Roadmap before closing the project.', 'alert-triangle');
            return saved;
        }

        // Include the event count so a stale tab cannot apply a decision to a later submission.
        function phaseReviewFingerprint(phase) {
            return JSON.stringify([phase?.done === true, phase?.date || null,
                phaseReviewStatus(phase), phase?.review?.version || 0,
                Array.isArray(phase?.review?.history) ? phase.review.history.length : 0]);
        }

        function changeRoadmapPhase(roadmap, phaseId, action, note, expected, at) {
            if (!projectRoadmapPhases.some(phase => phase.id === phaseId)) throw new Error('Invalid project phase.');
            const previous = roadmap?.[phaseId] || {};
            if (phaseReviewFingerprint(previous) !== expected) {
                throw new Error('This phase changed in another tab. Reopen the project and try again.');
            }
            const status = phaseReviewStatus(previous);
            if (action === 'toggle') {
                const done = previous.done !== true;
                if (done && roadmapCompletionBlocked(roadmap, phaseId)) {
                    throw new Error('Record approval for open client reviews before completing this phase.');
                }
                return { ...roadmap, [phaseId]: { ...previous, done, date: done ? at : null } };
            }
            const nextStatus = Object.hasOwn(phaseReviewTransitions[status], action) && phaseReviewTransitions[status][action];
            if (!nextStatus) throw new Error('This review action is not available.');
            const history = previous.review?.history || [];
            if (history.length >= 100) throw new Error('This phase has reached its review history limit.');
            const comment = typeof note === 'string' ? note.trim() : '';
            if (comment.length > 500) throw new Error('Keep review notes to 500 characters.');
            if (action === 'revise' && !comment) throw new Error('Add the requested changes before recording a revision.');
            const version = action === 'request' ? 1 :
                previous.review.version + (action === 'resubmit' ? 1 : 0);
            const review = {
                ...previous.review, status: nextStatus, version,
                history: [...history, { action, status: nextStatus, version, note: comment, at }]
            };
            const reopen = ['request', 'revise', 'resubmit'].includes(action);
            const updated = { ...roadmap, [phaseId]: { ...previous, ...(reopen ? { done: false, date: null } : {}), review } };
            if (reopen && updated.p_deploy?.done === true) {
                updated.p_deploy = { ...updated.p_deploy, done: false, date: null };
            }
            return updated;
        }
