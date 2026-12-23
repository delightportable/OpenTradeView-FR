"""Classe de base unifiée du cycle de vie des tâches périodiques en arrière-plan."""

from __future__ import annotations

import asyncio


class PeriodicTask:
    """Unifie la gestion de start / stop / _stop_event et l'annulation sûre des coroutines async."""

    task_name: str = "openview-task"

    def __init__(self) -> None:
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._stop_event.clear()
            self._task = asyncio.create_task(self._run_loop(), name=self.task_name)

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass

    async def _sleep_or_stop(self, seconds: float) -> bool:
        """Attend le nombre de secondes indiqué ; retourne True si un signal d'arrêt est reçu."""
        try:
            await asyncio.wait_for(self._stop_event.wait(), timeout=max(0.05, seconds))
            return True
        except asyncio.TimeoutError:
            return False

    async def _run_loop(self) -> None:
        raise NotImplementedError
