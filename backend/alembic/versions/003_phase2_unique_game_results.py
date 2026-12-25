"""Add unique index on game_results(date, game_slot)

Revision ID: 003_unique_game_results_slot
Revises: 002_production_hardening_indexes
Create Date: 2026-12-26 00:00:00.000000

"""
from alembic import op
import sqlalchemy as sa

revision = '003_unique_game_results_slot'
down_revision = '002_production_hardening_indexes'
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if 'game_results' not in inspector.get_table_names():
        return
    indexes = [idx['name'] for idx in inspector.get_indexes('game_results')]
    if 'uq_game_results_date_slot_idx' not in indexes:
        op.create_index(
            'uq_game_results_date_slot_idx',
            'game_results',
            ['date', 'game_slot'],
            unique=True,
        )


def downgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if 'game_results' not in inspector.get_table_names():
        return
    indexes = [idx['name'] for idx in inspector.get_indexes('game_results')]
    if 'uq_game_results_date_slot_idx' in indexes:
        op.drop_index('uq_game_results_date_slot_idx', table_name='game_results')
